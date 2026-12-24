// Per-collection push/pull logic: bookmarks, history, open tabs, live tabs,
// tab groups, sessions, extensions, extension settings, reading list,
// browser settings, versions/snapshots.
import {
  sealCollection, openCollection, sha256Hex, utf8,
} from './crypto.js';
import {
  buildBookmarkTree, applyBookmarkTree, mergeBookmarkTrees, bookmarkTreeEqual,
} from './bookmarks.js';
import * as Tabs from './tabs.js';
import { captureExtensionsPayload, listLocalExtensions } from './extensions.js';
import {
  getConfig, getRemote, updateRemote, getHistoryArchive, setHistoryArchive,
  getHistorySeen, setHistorySeen, getDirty, patchConfig,
} from './store.js';
import {
  bytesToB64, b64ToBytes, isHttpUrl, clampString,
} from './util.js';
import { t, LError, collectionLabel } from './i18n.js';

const AUTO_SNAPSHOT_COLLECTIONS = new Set(['bookmarks', 'settings', 'reading_list', 'sessions']);
const AUTO_SNAPSHOT_MIN_MS = 10 * 60 * 1000;
const MAX_VERSIONS_PER_COLLECTION = 30;

// ---------- reading list ----------

let readingSuppressUntil = 0;
export function suppressReadingEvents(ms = 1800) {
  readingSuppressUntil = Math.max(readingSuppressUntil, Date.now() + ms);
}
export function isReadingEventSuppressed() {
  return Date.now() < readingSuppressUntil;
}
export function readingListAvailable() {
  return !!(globalThis.chrome && chrome.readingList && typeof chrome.readingList.query === 'function');
}

export async function captureReadingListEntries() {
  if (!readingListAvailable()) return null;
  try {
    const list = await chrome.readingList.query({});
    return (list || []).map((e) => ({
      url: e.url, title: e.title || '', hasBeenRead: !!e.hasBeenRead,
      creationTime: e.creationTime || Date.now(), lastUpdateTime: e.lastUpdateTime || Date.now(),
    }));
  } catch {
    return [];
  }
}

export async function applyReadingList(entries) {
  if (!readingListAvailable()) return { applied: 0 };
  suppressReadingEvents(3500);
  const remote = new Map();
  for (const e of entries || []) if (isHttpUrl(e.url)) remote.set(e.url, e);
  let local = [];
  try { local = await chrome.readingList.query({}); } catch { local = []; }
  const localMap = new Map(local.map((e) => [e.url, e]));
  let applied = 0;
  for (const [url, e] of remote) {
    const cur = localMap.get(url);
    try {
      if (!cur) {
        await chrome.readingList.addEntry({ url, title: e.title || url, hasBeenRead: !!e.hasBeenRead });
        applied++;
      } else if (!!cur.hasBeenRead !== !!e.hasBeenRead || (e.title && cur.title !== e.title)) {
        await chrome.readingList.updateEntry({ url, title: e.title || cur.title || url, hasBeenRead: !!e.hasBeenRead });
        applied++;
      }
    } catch { /* skip invalid entry */ }
  }
  for (const [url] of localMap) {
    if (!remote.has(url)) {
      try { await chrome.readingList.removeEntry({ url }); applied++; } catch { /* ignore */ }
    }
  }
  suppressReadingEvents(2000);
  return { applied };
}

// ---------- privacy / supported browser settings ----------

const PRIVACY_AREAS = ['network', 'services', 'websites'];

export async function capturePrivacy() {
  const out = {};
  const privacy = globalThis.chrome && chrome.privacy;
  if (!privacy) return out;
  for (const area of PRIVACY_AREAS) {
    const api = privacy[area];
    if (!api) continue;
    for (const key of Object.keys(api)) {
      const setting = api[key];
      if (!setting || typeof setting.get !== 'function') continue;
      try {
        const res = await setting.get({});
        if (!res || res.value === undefined || !res.levelOfControl) continue;
        if (res.levelOfControl === 'not_controllable') continue;
        if (typeof res.value !== 'boolean' && typeof res.value !== 'string') continue;
        out[area + '.' + key] = { value: res.value, levelOfControl: res.levelOfControl };
      } catch { /* some properties need incognito args */ }
    }
  }
  return out;
}

export async function applyPrivacy(map) {
  let applied = 0, skipped = 0;
  const privacy = globalThis.chrome && chrome.privacy;
  if (!privacy || !map) return { applied, skipped };
  for (const [path, entry] of Object.entries(map)) {
    const [area, key] = path.split('.');
    const setting = privacy[area] && privacy[area][key];
    if (!setting || typeof setting.set !== 'function' || !entry || entry.value === undefined) { skipped++; continue; }
    try {
      const cur = await setting.get({});
      if (cur && cur.levelOfControl === 'controlled_by_other_extensions') { skipped++; continue; }
      await setting.set({ value: entry.value, scope: 'regular' });
      applied++;
    } catch { skipped++; }
  }
  return { applied, skipped };
}

// ---------- collection payload builders ----------

export async function buildCollectionPayload(cfg, collection) {
  const base = { deviceId: cfg.deviceId, deviceName: cfg.deviceName, ts: Date.now() };
  switch (collection) {
    case 'bookmarks':
      return { ...base, tree: await buildBookmarkTree() };
    case 'open_tabs':
      return await Tabs.captureOpenTabsSnapshot(cfg.deviceId, cfg.deviceName);
    case 'live_tabs': {
      const mode = cfg.prefs.liveTabs ? (cfg.prefs.liveTabsMode || 'all') : 'off';
      return await Tabs.captureLiveTabs(cfg.deviceId, cfg.deviceName, mode);
    }
    case 'tab_groups':
      return await Tabs.captureTabGroups(cfg.deviceId, cfg.deviceName);
    case 'sessions':
      return await Tabs.captureCurrentSession(cfg.deviceId, cfg.deviceName);
    case 'extensions':
      return await captureExtensionsPayload(cfg.deviceId, cfg.deviceName);
    case 'extension_settings': {
      const remote = await getRemote();
      return { ...base, bundles: remote.extensionSettings || {} };
    }
    case 'reading_list': {
      if (!readingListAvailable()) return null;
      const entries = await captureReadingListEntries();
      return { ...base, entries: entries || [] };
    }
    case 'settings': {
      const privacy = await capturePrivacy();
      return { ...base, privacy, prefs: cfg.prefs };
    }
    case 'history': {
      const archive = await getHistoryArchive();
      return { ...base, visits: archive.slice(-5000) };
    }
    default:
      return null;
  }
}

// ---------- version / snapshot payloads ----------

export async function buildVersionSnapshot(cfg, adk, collection) {
  const payload = await buildCollectionPayload(cfg, collection);
  if (!payload) throw LError('err.versionBuildFailed', { collection: collectionLabel(collection) });
  const data = await sealCollection(adk, collection, payload);
  return { payload, data };
}

export async function restoreSnapshotPayload(cfg, api, adk, collection, payload) {
  switch (collection) {
    case 'bookmarks':
      await applyBookmarkTree(payload.tree);
      return t('restore.bookmarks');
    case 'settings': {
      const res = await applyPrivacy(payload.privacy || {});
      if (payload.prefs && typeof payload.prefs === 'object') {
        await patchConfig({ prefs: { ...cfg.prefs, ...payload.prefs } });
      }
      return t('restore.settings', { count: res.applied });
    }
    case 'reading_list': {
      const res = await applyReadingList(payload.entries || []);
      return t('restore.readingList', { count: res.applied });
    }
    case 'sessions': {
      const n = await Tabs.restoreSessionPayload(payload);
      return t('restore.windows', { count: n });
    }
    case 'extension_settings': {
      const bundles = payload.bundles || {};
      await updateRemote((remote) => {
        remote.extensionSettings = { ...(remote.extensionSettings || {}), ...bundles };
      });
      return t('restore.extensionSettings', { count: Object.keys(bundles).length });
    }
    case 'tab_groups': {
      const groups = payload.groups || [];
      if (groups.length) {
        await Tabs.restoreSessionPayload({
          windows: groups.map((g) => ({
            tabs: (g.tabs || []).map((t) => ({
              url: t.url, title: t.title, pinned: !!t.pinned,
              groupTitle: g.title || '', groupColor: g.color || 'grey', groupCollapsed: !!g.collapsed,
            })),
          })),
        });
      }
      return t('restore.tabGroups', { count: groups.length });
    }
    case 'extensions':
      return t('restore.extensions');
    case 'open_tabs':
    case 'live_tabs': {
      const tabs = payload.tabs || [];
      if (tabs.length) await Tabs.restoreSessionPayload({ windows: [{ tabs }] });
      return t('restore.tabs', { count: tabs.length });
    }
    case 'history': {
      const visits = payload.visits || [];
      const archive = await getHistoryArchive();
      const seen = await getHistorySeen();
      let added = 0;
      for (const v of visits) {
        const key = `v|${v.url}|${Math.floor((v.visitTime || 0) / 1000)}`;
        if (seen[key]) continue;
        seen[key] = Date.now();
        archive.push({ url: v.url, title: v.title || '', visitTime: v.visitTime || Date.now(), deviceId: v.deviceId || cfg.deviceId, deviceName: v.deviceName || cfg.deviceName, local: false });
        added++;
      }
      await setHistoryArchive(archive.slice(-80000));
      await setHistorySeen(seen);
      return t('restore.history', { count: added });
    }
    default:
      return t('restore.default');
  }
}

// ---------- history helpers ----------

function trimSeen(seen) {
  const keys = Object.keys(seen);
  if (keys.length <= 60000) return seen;
  const keep = keys.slice(keys.length - 40000);
  const out = {};
  for (const k of keep) out[k] = seen[k];
  return out;
}

export function enqueueHistoryVisit(cfg, visit, pending, seen, archive) {
  if (!visit || !isHttpUrl(visit.url)) return { added: false };
  const visitTime = visit.visitTime || Date.now();
  const sec = Math.floor(visitTime / 1000);
  const key = `l|${visit.url}|${sec}`;
  if (seen[key]) return { added: false };
  seen[key] = Date.now();
  const title = clampString(visit.title || '', 300);
  pending.push({ url: visit.url, title, visitTime });
  archive.push({ url: visit.url, title, visitTime, deviceId: cfg.deviceId, deviceName: cfg.deviceName, local: true });
  return { added: true };
}

export async function pushPendingHistory(cfg, api, adk) {
  const raw = await chrome.storage.local.get('hs.pendingHistory');
  const pending = Array.isArray(raw['hs.pendingHistory']) ? raw['hs.pendingHistory'] : [];
  if (!pending.length) return { ok: true, more: false };
  const batch = pending.slice(0, 400);
  const payload = { deviceId: cfg.deviceId, deviceName: cfg.deviceName, ts: Date.now(), visits: batch };
  const data = await sealCollection(adk, 'history', payload);
  await api.append([{ collection: 'history', data, ts: payload.ts }]);
  const rest = pending.slice(batch.length);
  await chrome.storage.local.set({ 'hs.pendingHistory': rest });
  return { ok: true, more: rest.length > 0 };
}

export async function applyRemoteHistory(cfg, payload) {
  if (!cfg.prefs.history) return;
  const visits = Array.isArray(payload.visits) ? payload.visits : [];
  if (!visits.length) return;
  const archive = await getHistoryArchive();
  const seen = await getHistorySeen();
  let changed = false;
  const recentForBrowser = [];
  const now = Date.now();
  for (const v of visits) {
    if (!v || !isHttpUrl(v.url)) continue;
    const visitTime = v.visitTime || payload.ts || now;
    const key = `r|${payload.deviceId || entryDevice(payload)}|${v.url}|${Math.floor(visitTime / 1000)}`;
    if (seen[key]) continue;
    seen[key] = now;
    archive.push({
      url: v.url, title: clampString(v.title || '', 300), visitTime,
      deviceId: payload.deviceId || '', deviceName: payload.deviceName || '', local: false,
    });
    changed = true;
    if (visitTime > now - 7 * 24 * 3600 * 1000 && recentForBrowser.length < 75) {
      recentForBrowser.push(v.url);
    }
  }
  if (!changed) return;
  archive.sort((a, b) => (a.visitTime || 0) - (b.visitTime || 0));
  await setHistoryArchive(archive.slice(-80000));
  await setHistorySeen(trimSeen(seen));
  // Chromium's extension API can only add a visit "now"; add recent pages
  // so they appear in the browser's own history too.
  for (const url of recentForBrowser) {
    try { await chrome.history.addUrl({ url }); } catch { /* ignore */ }
  }
}

function entryDevice(payload) {
  return payload.deviceId || '';
}

export async function backfillLocalHistory(days = 7) {
  const cfg = await getConfig();
  const raw = await chrome.storage.local.get(['hs.pendingHistory', 'hs.historySeen', 'hs.historyArchive']);
  const pending = Array.isArray(raw['hs.pendingHistory']) ? raw['hs.pendingHistory'] : [];
  const seen = raw['hs.historySeen'] && typeof raw['hs.historySeen'] === 'object' ? raw['hs.historySeen'] : {};
  const archive = Array.isArray(raw['hs.historyArchive']) ? raw['hs.historyArchive'] : [];
  const startTime = Date.now() - Math.max(1, Math.min(days, 90)) * 24 * 3600 * 1000;
  let added = 0;
  // chrome.history.search returns at most maxResults; paginate by endTime.
  let endTime = Date.now() + 1000;
  const collected = [];
  for (let page = 0; page < 10; page++) {
    let items = [];
    try {
      items = await chrome.history.search({ text: '', startTime, endTime, maxResults: 5000 });
    } catch { break; }
    if (!items || !items.length) break;
    for (const it of items) collected.push(it);
    if (items.length < 5000) break;
    const oldest = Math.min(...items.map((x) => x.lastVisitTime || 0));
    if (!oldest || oldest <= startTime) break;
    endTime = oldest - 1;
  }
  for (const it of collected) {
    if (!it || !isHttpUrl(it.url)) continue;
    const visitTime = it.lastVisitTime || Date.now();
    const key = `l|${it.url}|${Math.floor(visitTime / 1000)}`;
    if (seen[key]) continue;
    seen[key] = Date.now();
    pending.push({ url: it.url, title: clampString(it.title || '', 300), visitTime });
    archive.push({ url: it.url, title: clampString(it.title || '', 300), visitTime, deviceId: cfg.deviceId, deviceName: cfg.deviceName, local: true });
    added++;
  }
  archive.sort((a, b) => (a.visitTime || 0) - (b.visitTime || 0));
  await chrome.storage.local.set({
    'hs.pendingHistory': pending, 'hs.historySeen': trimSeen(seen),
    'hs.historyArchive': archive.slice(-80000),
  });
  return { added, pending: pending.length };
}

export async function searchHistoryArchive(query, opts = {}) {
  const archive = await getHistoryArchive();
  const q = String(query || '').trim().toLowerCase();
  const device = opts.device || '';
  const limit = Math.max(1, Math.min(Number(opts.limit) || 300, 1000));
  const out = [];
  for (let i = archive.length - 1; i >= 0 && out.length < limit; i--) {
    const e = archive[i];
    if (device && e.deviceId !== device) continue;
    if (q && !((e.url || '').toLowerCase().includes(q) || (e.title || '').toLowerCase().includes(q))) continue;
    out.push(e);
  }
  return out;
}

// ---------- push one collection ----------

async function maybeAutoSnapshot(cfg, api, collection, sealedData, payload) {
  if (!cfg.prefs.versions) return;
  try {
    const raw = await chrome.storage.local.get('hs.autoSnap');
    const map = (raw['hs.autoSnap'] && typeof raw['hs.autoSnap'] === 'object') ? raw['hs.autoSnap'] : {};
    const withoutTs = JSON.stringify(payload, (k, v) => (k === 'ts' ? undefined : v));
    const hash = await sha256Hex(withoutTs);
    const last = map[collection];
    const now = Date.now();
    if (last && (now - last.at < AUTO_SNAPSHOT_MIN_MS || last.hash === hash)) return;
    await api.createSnapshot(collection, t('label.autoBackup'), sealedData);
    map[collection] = { at: now, hash };
    await chrome.storage.local.set({ 'hs.autoSnap': map });
    // Keep at most MAX_VERSIONS_PER_COLLECTION snapshots per collection.
    try {
      const list = await api.listSnapshots(collection);
      const snaps = (list && list.snapshots) || [];
      for (const old of snaps.slice(MAX_VERSIONS_PER_COLLECTION)) {
        await api.deleteSnapshot(old.id).catch(() => {});
      }
    } catch { /* ignore pruning errors */ }
  } catch { /* auto snapshot is best-effort */ }
}

export async function pushCollection(cfg, api, adk, collection) {
  if (collection === 'history') return await pushPendingHistory(cfg, api, adk);
  if (collection === 'extension_settings') return { ok: true, skip: true };
  const payload = await buildCollectionPayload(cfg, collection);
  if (!payload) return { ok: true, skip: true };
  if (collection === 'live_tabs') {
    const mode = payload.mode || 'off';
    const stable = JSON.stringify({ ...payload, ts: undefined });
    const raw = await chrome.storage.local.get('hs.liveLast');
    if (raw['hs.liveLast'] === stable) return { ok: true, skip: true };
    const data = await sealCollection(adk, 'live_tabs', payload);
    await api.append([{ collection: 'live_tabs', data, ts: payload.ts }]);
    await chrome.storage.local.set({ 'hs.liveLast': stable });
    return { ok: true, more: false };
  }
  const data = await sealCollection(adk, collection, payload);
  await api.append([{ collection, data, ts: payload.ts || Date.now() }]);
  if (AUTO_SNAPSHOT_COLLECTIONS.has(collection)) {
    await maybeAutoSnapshot(cfg, api, collection, data, payload);
  }
  return { ok: true, more: false };
}

// ---------- apply one remote entry ----------

export async function applyRemoteEntry(cfg, adk, entry) {
  if (!entry || entry.deviceId === cfg.deviceId) return;
  let payload;
  try {
    payload = await openCollection(adk, entry.collection, entry.data);
  } catch (e) {
    // Wrong key or corrupt entry: skip this entry but keep syncing.
    await chrome.storage.local.set({
      'hs.lastDecryptError': {
        collection: entry.collection, seq: entry.seq, message: String(e && e.message || e),
        i18nKey: (e && e.i18nKey) || '', i18nParams: (e && e.i18nParams) || null, at: Date.now(),
      },
    });
    return;
  }
  if (!payload || typeof payload !== 'object') return;
  const prefs = cfg.prefs || {};
  switch (entry.collection) {
    case 'bookmarks': {
      if (!prefs.bookmarks) return;
      const local = await buildBookmarkTree();
      if (bookmarkTreeEqual(local, payload.tree)) return;
      const dirty = await getDirty();
      if (dirty.includes('bookmarks')) {
        // Local edits are not pushed yet: merge instead of overwriting them.
        const merged = mergeBookmarkTrees(local, payload.tree);
        if (!bookmarkTreeEqual(merged, local)) await applyBookmarkTree(merged);
      } else {
        await applyBookmarkTree(payload.tree);
      }
      return;
    }
    case 'history':
      await applyRemoteHistory(cfg, payload);
      return;
    case 'open_tabs': {
      const ts = payload.ts || entry.ts || Date.now();
      await updateRemote((remote) => {
        remote.openTabs = remote.openTabs || {};
        const prev = remote.openTabs[payload.deviceId];
        if (!prev || (prev.ts || 0) <= ts) {
          remote.openTabs[payload.deviceId] = {
            deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
            ts, tabs: payload.tabs || [], groups: payload.groups || [],
          };
        }
      });
      return;
    }
    case 'live_tabs': {
      const ts = payload.ts || entry.ts || Date.now();
      await updateRemote((remote) => {
        remote.liveTabs = remote.liveTabs || {};
        remote.liveTabs[payload.deviceId] = {
          deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
          ts, mode: payload.mode || 'off', tabs: payload.tabs || [], groups: payload.groups || [],
        };
      });
      if (prefs.liveTabs) {
        try {
          if (!payload.mode || payload.mode === 'off') await Tabs.closeMirror(payload.deviceId);
          else await Tabs.mirrorLiveState(payload.deviceId, payload);
        } catch { /* mirror failure must not break sync */ }
      }
      return;
    }
    case 'tab_groups': {
      const ts = payload.ts || entry.ts || Date.now();
      await updateRemote((remote) => {
        remote.tabGroups = remote.tabGroups || {};
        remote.tabGroups[payload.deviceId] = {
          deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
          ts, groups: payload.groups || [],
        };
      });
      return;
    }
    case 'sessions': {
      const ts = payload.ts || entry.ts || Date.now();
      if (Array.isArray(payload.windows)) {
        await updateRemote((remote) => {
          remote.sessionsCurrent = remote.sessionsCurrent || {};
          remote.sessionsCurrent[payload.deviceId] = {
            deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
            ts, windows: payload.windows,
          };
        });
      }
      return;
    }
    case 'extensions': {
      const ts = payload.ts || entry.ts || Date.now();
      await updateRemote((remote) => {
        remote.extensions = remote.extensions || {};
        remote.extensions[payload.deviceId] = {
          deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
          ts, extensions: Array.isArray(payload.extensions) ? payload.extensions : [],
        };
      });
      return;
    }
    case 'extension_settings': {
      if (!payload.extId) return;
      const ts = payload.ts || entry.ts || Date.now();
      await updateRemote((remote) => {
        remote.extensionSettings = remote.extensionSettings || {};
        remote.extensionSettings[payload.extId] = {
          extId: payload.extId, name: payload.name || payload.extId,
          label: payload.label || '', dataB64: payload.dataB64 || '',
          deviceId: payload.deviceId || '', deviceName: payload.deviceName || '',
          ts,
        };
      });
      return;
    }
    case 'reading_list': {
      if (!prefs.readingList) return;
      await applyReadingList(payload.entries || []);
      await updateRemote((remote) => {
        remote.readingList = {
          deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
          ts: payload.ts || entry.ts || Date.now(), entries: payload.entries || [],
        };
      });
      return;
    }
    case 'settings': {
      if (!prefs.settings) return;
      const res = await applyPrivacy(payload.privacy || {});
      if (payload.prefs && typeof payload.prefs === 'object') {
        const cfgNow = await getConfig();
        await patchConfig({ prefs: { ...cfgNow.prefs, ...payload.prefs } });
      }
      await updateRemote((remote) => {
        remote.settings = {
          deviceId: payload.deviceId, deviceName: payload.deviceName || 'Device',
          ts: payload.ts || entry.ts || Date.now(),
          privacyKeys: Object.keys(payload.privacy || {}).length, applied: res.applied,
        };
      });
      return;
    }
    default:
      return;
  }
}

// ---------- extension settings bundles ----------

export async function uploadExtensionSettings(cfg, api, adk, { extId, name, label, dataText, dataB64 }) {
  extId = String(extId || '').trim();
  if (!extId) throw LError('err.extIdRequired');
  let b64 = dataB64;
  if (!b64) {
    if (typeof dataText !== 'string' || !dataText.trim()) throw LError('err.settingsEmpty');
    b64 = bytesToB64(utf8(dataText));
  }
  const payload = {
    extId, name: clampString(name || extId, 120), label: clampString(label || '', 120),
    ts: Date.now(), deviceId: cfg.deviceId, deviceName: cfg.deviceName, dataB64: b64,
  };
  const data = await sealCollection(adk, 'extension_settings', payload);
  await api.append([{ collection: 'extension_settings', data, ts: payload.ts }]);
  await updateRemote((remote) => {
    remote.extensionSettings = remote.extensionSettings || {};
    remote.extensionSettings[extId] = {
      extId, name: payload.name, label: payload.label, dataB64: b64,
      deviceId: cfg.deviceId, deviceName: cfg.deviceName, ts: payload.ts,
    };
  });
  return { extId, ts: payload.ts };
}

// Re-export helpers needed by engine/UI.
export { listLocalExtensions, bytesToB64, b64ToBytes };
