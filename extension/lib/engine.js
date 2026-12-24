// Heliumyncer sync engine: auth, pull/push orchestration, watch loop,
// inbox/envelopes, versions, and UI status.
import { Api, ApiError } from './api.js';
import * as C from './collections.js';
import * as Crypto from './crypto.js';
import * as Tabs from './tabs.js';
import {
  getConfig, setConfig, patchConfig, clearAccountConfig, defaultConfig,
  getRemote, updateRemote, getHistoryArchive, getDirty, setDirty,
} from './store.js';
import { listLocalExtensions } from './extensions.js';
import { buildBookmarkTree, countBookmarkNodes } from './bookmarks.js';
import {
  ALARM_SYNC, SYNC_MINUTES, DEFAULT_PREFS, uuid, platformName, defaultDeviceName,
  clampString, sleep, bytesToB64, b64ToBytes, isHttpUrl,
} from './util.js';
import { t, LError } from './i18n.js';

const BOOT_KEY = 'hs.bootstrapped';
let syncPromise = null;
let flushTimer = null;
let watchRunning = false;
let watchAbort = null;
let watchGeneration = 0;
let dirtyChain = Promise.resolve();
const MAX_ENTRY_SYNC_PASSES = 4;

export function normalizeServerUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) throw LError('err.serverRequired');
  if (!/^https?:\/\//i.test(s)) {
    const host = s.split('/')[0].split(':')[0];
    const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host);
    s = (local ? 'http://' : 'https://') + s;
  }
  let u;
  try { u = new URL(s); } catch { throw LError('err.serverInvalid', { value: raw }); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw LError('err.serverScheme');
  return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
}

export async function fetchServerInfo(serverUrl) {
  const url = normalizeServerUrl(serverUrl);
  const info = await new Api(url).info();
  if (!info || info.service !== 'helium-syncer') throw LError('err.notHeliumyncer');
  return { url, info };
}

function validateUsername(u) {
  u = String(u || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(u)) throw LError('err.usernameInvalid');
  return u;
}

function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw LError('err.passwordMin');
  return p;
}

function stdB64(u8) { return bytesToB64(u8); }

function newDeviceIdentity(cfg, forceNew) {
  if (!forceNew && cfg && cfg.deviceId && cfg.deviceKeys) {
    return { deviceId: cfg.deviceId, deviceKeys: cfg.deviceKeys };
  }
  return { deviceId: uuid(), deviceKeys: Crypto.generateDeviceKeys() };
}

function devicePayloadFor(deviceId, deviceName, deviceKeys) {
  return {
    id: deviceId,
    name: clampString(deviceName || defaultDeviceName(), 80),
    platform: platformName(),
    x25519Pub: deviceKeys.x25519Pub,
    mlkemPub: deviceKeys.mlkemPub,
  };
}

// ---------- bootstrapped flag ----------

async function isBootstrapped() {
  const raw = await chrome.storage.local.get(BOOT_KEY);
  return raw[BOOT_KEY] === true;
}
async function setBootstrapped(v) {
  await chrome.storage.local.set({ [BOOT_KEY]: !!v });
}

async function clearLocalCaches() {
  await chrome.storage.local.remove([
    'hs.remote', 'hs.historyArchive', 'hs.historySeen', 'hs.pendingHistory',
    'hs.dirty', 'hs.liveLast', 'hs.autoSnap', BOOT_KEY, 'hs.lastDecryptError',
    'hs.lastEnvelopeError',
  ]);
}

// ---------- auth ----------

export async function registerAccount({ serverUrl, username, password, invite, deviceName }) {
  const uname = validateUsername(username);
  const pass = validatePassword(password);
  const { url, info } = await fetchServerInfo(serverUrl);
  if (info.registration === 'closed') throw LError('err.registrationClosed');
  if (info.registration === 'invite' && !String(invite || '').trim()) throw LError('err.inviteRequired');

  const saltB64 = stdB64(Crypto.randomBytes(16));
  const keys = await Crypto.deriveKeys(pass, saltB64);
  const adk = await Crypto.generateADK();
  const adkBytes = adk;
  const pwWrap = await Crypto.wrapADK(adk, keys.pwKey);

  const old = await getConfig();
  let ident;
  // A previous, not-connected device identity may be reused; a connected one belongs to an account.
  if (!old.connected && old.deviceId && old.deviceKeys) ident = { deviceId: old.deviceId, deviceKeys: old.deviceKeys };
  else ident = newDeviceIdentity(old, true);
  const dName = clampString(deviceName || old.deviceName || defaultDeviceName(), 80);
  const api = new Api(url);
  const res = await api.register({
    username: uname, invite: String(invite || '').trim(), salt: saltB64,
    authKey: keys.authKeyB64, pwWrap,
    device: devicePayloadFor(ident.deviceId, dName, ident.deviceKeys),
  });

  const fresh = defaultConfig();
  fresh.serverUrl = url;
  fresh.username = uname;
  fresh.userId = res.userId;
  fresh.deviceId = ident.deviceId;
  fresh.deviceName = dName;
  fresh.token = res.token;
  fresh.authKey = keys.authKeyB64;
  fresh.salt = saltB64;
  fresh.adk = stdB64(adkBytes);
  fresh.deviceKeys = ident.deviceKeys;
  fresh.connected = true;
  fresh.paused = false;
  fresh.lastSeq = 0;
  fresh.lastSyncAt = 0;
  fresh.lastError = '';
  fresh.prefs = { ...DEFAULT_PREFS, ...(old.prefs || {}) };
  fresh.pqPaired = {};
  fresh.serverInfo = info;
  fresh.createdAt = Date.now();
  await clearLocalCaches();
  await setConfig(fresh);
  await ensureAlarm();
  await bootstrapLocal(fresh);
  try { await syncNow({ initial: true }); } catch { /* status holds lastError */ }
  restartWatch();
  return await status();
}

export async function loginAccount({ serverUrl, username, password, deviceName }) {
  const uname = validateUsername(username);
  const pass = validatePassword(password);
  const { url, info } = await fetchServerInfo(serverUrl);
  const saltRes = await new Api(url).salt(uname);
  const saltB64 = saltRes.salt;
  const keys = await Crypto.deriveKeys(pass, saltB64);
  const old = await getConfig();
  let ident;
  if (!old.connected && old.deviceId && old.deviceKeys) ident = { deviceId: old.deviceId, deviceKeys: old.deviceKeys };
  else ident = newDeviceIdentity(old, true);
  const dName = clampString(deviceName || old.deviceName || defaultDeviceName(), 80);
  const api = new Api(url);
  let res;
  try {
    res = await api.login({ username: uname, authKey: keys.authKeyB64, device: devicePayloadFor(ident.deviceId, dName, ident.deviceKeys) });
  } catch (e) {
    // Device ID collision with another account (extremely rare): retry once with a fresh identity.
    if (e && e.code === 'device_exists') {
      ident = newDeviceIdentity(old, true);
      res = await api.login({ username: uname, authKey: keys.authKeyB64, device: devicePayloadFor(ident.deviceId, dName, ident.deviceKeys) });
    } else {
      throw e;
    }
  }
  let adkBytes;
  try {
    adkBytes = await Crypto.unwrapADK(res.pwWrap, keys.pwKey);
  } catch {
    throw LError('err.unwrapFailed');
  }
  const fresh = defaultConfig();
  fresh.serverUrl = url;
  fresh.username = uname;
  fresh.userId = res.userId;
  fresh.deviceId = ident.deviceId;
  fresh.deviceName = dName;
  fresh.token = res.token;
  fresh.authKey = keys.authKeyB64;
  fresh.salt = saltB64;
  fresh.adk = stdB64(adkBytes);
  fresh.deviceKeys = ident.deviceKeys;
  fresh.connected = true;
  fresh.paused = false;
  fresh.lastSeq = 0;
  fresh.lastSyncAt = 0;
  fresh.lastError = '';
  fresh.prefs = { ...DEFAULT_PREFS, ...(old.prefs || {}) };
  fresh.pqPaired = {};
  fresh.serverInfo = info;
  fresh.createdAt = Date.now();
  await clearLocalCaches();
  await setConfig(fresh);
  await ensureAlarm();
  await bootstrapLocal(fresh);
  try { await syncNow({ initial: true }); } catch { /* status holds lastError */ }
  restartWatch();
  return await status();
}

export async function logoutAccount() {
  const cfg = await getConfig();
  stopWatch();
  try { await Tabs.closeAllMirrors(); } catch { /* ignore */ }
  if (cfg.connected && cfg.token && cfg.serverUrl) {
    try { await new Api(cfg.serverUrl, cfg.token).logout(); } catch { /* offline logout is fine */ }
  }
  await clearLocalCaches();
  await clearAccountConfig();
  return await status();
}

export async function changePassword(newPassword) {
  const cfg = await getConfig();
  if (!cfg.connected) throw LError('err.notConnected');
  const pass = validatePassword(newPassword);
  const keys = await Crypto.deriveKeys(pass, cfg.salt);
  const adkBytes = b64ToBytes(cfg.adk);
  const pwWrap = await Crypto.wrapADK(adkBytes, keys.pwKey);
  const api = new Api(cfg.serverUrl, cfg.token);
  await api.changePassword({ authKey: keys.authKeyB64, pwWrap });
  await patchConfig({ authKey: keys.authKeyB64 });
  return { ok: true };
}

// ---------- alarms & bootstrap ----------

export async function ensureAlarm() {
  try {
    await chrome.alarms.create(ALARM_SYNC, { periodInMinutes: SYNC_MINUTES });
  } catch { /* ignore */ }
}

async function bootstrapLocal(cfg) {
  const dirty = [];
  for (const c of ['bookmarks', 'open_tabs', 'tab_groups', 'sessions', 'extensions', 'settings']) dirty.push(c);
  if (C.readingListAvailable()) dirty.push('reading_list');
  if (cfg.prefs && cfg.prefs.liveTabs) dirty.push('live_tabs');
  await setDirty(dirty);
  if (!(await isBootstrapped())) {
    try { await C.backfillLocalHistory(7); } catch { /* ignore */ }
    await setBootstrapped(true);
  }
}

// ---------- dirty flags ----------

async function addDirtyNow(collection) {
  const list = await getDirty();
  if (!list.includes(collection)) {
    list.push(collection);
    await setDirty(list);
  }
}

export function markDirty(collection, delay = 1200) {
  dirtyChain = dirtyChain.then(() => addDirtyNow(collection)).catch(() => {});
  scheduleFlush(delay);
  return dirtyChain;
}

export function scheduleFlush(ms = 1200) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    syncNow().catch(() => {});
  }, Math.max(50, ms));
}

// ---------- sync ----------

async function flushDirty(cfg, api, adk) {
  let lastError = '';
  for (let pass = 0; pass < 6; pass++) {
    const list = await getDirty();
    if (!list.length) break;
    const keep = [];
    let progressed = false;
    for (const collection of list) {
      try {
        const res = await C.pushCollection(cfg, api, adk, collection);
        if (res && res.more) keep.push(collection);
        if (!res || !res.skip) progressed = true;
      } catch (e) {
        lastError = collection + ': ' + (e && e.message ? e.message : e);
        keep.push(collection);
      }
    }
    const pushed = new Set(list.filter((c) => !keep.includes(c)));
    const current = await getDirty();
    const next = current.filter((c) => !pushed.has(c) || keep.includes(c));
    for (const k of keep) if (!next.includes(k)) next.push(k);
    await setDirty(next);
    if (!progressed && !next.some((c) => keep.includes(c))) break;
    if (!next.length) break;
  }
  if (lastError) throw new Error(lastError);
}

async function pullChanges(cfg, api, adk) {
  let lastSeq = Number(cfg.lastSeq) || 0;
  let passes = 0;
  while (passes++ < 500) {
    const res = await api.changes(lastSeq, { limit: 500 });
    let entries = (res && res.entries) || [];
    if (typeof res.head === 'number' && res.head < lastSeq) {
      // Server data was reset; start over.
      lastSeq = 0;
      await patchConfig({ lastSeq: 0 });
      continue;
    }
    if (!entries.length) break;
    for (const entry of entries) {
      if (entry.deviceId !== cfg.deviceId) {
        try {
          await C.applyRemoteEntry(cfg, adk, entry);
        } catch (e) {
          await chrome.storage.local.set({ 'hs.lastApplyError': { collection: entry.collection, seq: entry.seq, message: String(e && e.message || e), at: Date.now() } });
        }
      }
      lastSeq = entry.seq;
    }
    await patchConfig({ lastSeq });
    if (!res.hasMore) break;
  }
}

async function processInbox(cfg, api, adk) {
  let res;
  try { res = await api.listInbox(); } catch { return; }
  const items = (res && res.items) || [];
  for (const item of items) {
    try {
      if (item.kind === 'send_tab') {
        let payload = null;
        try { payload = await Crypto.openCollection(adk, 'send_tab', item.data); } catch { payload = null; }
        if (payload && cfg.prefs.sendTab) {
          const opened = await Tabs.openSentTab(payload);
          if (opened) {
            try {
              await chrome.notifications.create('hs-send-' + item.id, {
                type: 'basic', iconUrl: 'icons/icon128.png', title: 'Heliumyncer',
                message: t('notify.tabOpened', { title: clampString(payload.title || payload.url, 140) }),
                silent: true,
              });
            } catch { /* notifications may be disabled */ }
          }
        }
      }
      await api.deleteInbox(item.id);
    } catch { /* keep unacked item for the next sync */ }
  }
}

async function processEnvelopes(cfg, api, adk) {
  if (!cfg.deviceKeys) return;
  let res;
  try { res = await api.listEnvelopes(); } catch { return; }
  const envs = (res && res.envelopes) || [];
  if (!envs.length) return;
  const adkBytes = adk;
  let pairedChanged = false;
  const updatedCfg = await getConfig();
  for (const env of envs) {
    try {
      const opened = await Crypto.openHybridEnvelope(env, cfg.deviceKeys);
      if (!opened || opened.length !== adkBytes.length) throw LError('err.keySizeMismatch');
      let diff = 0;
      for (let i = 0; i < opened.length; i++) diff |= opened[i] ^ adkBytes[i];
      if (diff !== 0) throw LError('err.adkMismatch');
      updatedCfg.pqPaired = updatedCfg.pqPaired || {};
      updatedCfg.pqPaired[env.fromDevice] = { at: Date.now(), alg: env.alg, verified: true };
      pairedChanged = true;
      await api.deleteEnvelope(env.id);
    } catch (e) {
      await chrome.storage.local.set({
        'hs.lastEnvelopeError': {
          id: env.id, fromDevice: env.fromDevice, message: String(e && e.message || e),
          i18nKey: (e && e.i18nKey) || '', i18nParams: (e && e.i18nParams) || null, at: Date.now(),
        },
      });
    }
  }
  if (pairedChanged) await setConfig(updatedCfg);
}

async function syncNowInternal(opts = {}) {
  const cfg0 = await getConfig();
  if (!cfg0.connected || !cfg0.token || !cfg0.adk) return await status();
  if (cfg0.paused && !opts.force) return await status();
  const adk = b64ToBytes(cfg0.adk);
  const api = new Api(cfg0.serverUrl, cfg0.token);
  const initial = !!opts.initial || !(await isBootstrapped());
  try {
    let cfg = cfg0;
    if (initial) {
      await pullChanges(cfg, api, adk);
      await bootstrapLocal(cfg);
    }
    await flushDirty(cfg, api, adk);
    for (let i = 0; i < MAX_ENTRY_SYNC_PASSES; i++) {
      const before = (await getConfig()).lastSeq;
      await pullChanges(cfg, api, adk);
      const after = (await getConfig()).lastSeq;
      if (after === before) break;
    }
    await processInbox(cfg, api, adk);
    await processEnvelopes(cfg, api, adk);
    await flushDirty(cfg, api, adk);
    await patchConfig({ lastSyncAt: Date.now(), lastError: '', lastErrorKey: '', lastErrorParams: null });
    await updateBadge(cfg);
  } catch (e) {
    await patchConfig({
      lastError: String(e && e.message ? e.message : e),
      lastErrorKey: (e && e.i18nKey) || '',
      lastErrorParams: (e && e.i18nParams) || null,
    });
    await updateBadge(cfg0);
    throw e;
  }
  return await status();
}

export function syncNow(opts = {}) {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    try { return await syncNowInternal(opts); }
    finally { syncPromise = null; }
  })();
  return syncPromise;
}

// ---------- watcher ----------

export function stopWatch() {
  watchGeneration++;
  if (watchAbort) { try { watchAbort.abort(); } catch { /* ignore */ } watchAbort = null; }
  watchRunning = false;
}

export function restartWatch() {
  stopWatch();
  startWatch();
}

export function startWatch() {
  if (watchRunning) return;
  watchRunning = true;
  const generation = ++watchGeneration;
  (async () => {
    let backoff = 1500;
    while (watchRunning && generation === watchGeneration) {
      const cfg = await getConfig();
      if (!cfg.connected || cfg.paused || !cfg.token) break;
      const ctrl = new AbortController();
      watchAbort = ctrl;
      const kill = setTimeout(() => { try { ctrl.abort(); } catch { /* ignore */ } }, 30000);
      try {
        const res = await new Api(cfg.serverUrl, cfg.token).watch(cfg.lastSeq, 20, ctrl.signal);
        backoff = 1500;
        if (res && res.changed) {
          try { await syncNow(); } catch { /* lastError stored */ }
        }
      } catch (e) {
        if (!e || e.name !== 'AbortError') {
          await sleep(backoff);
          backoff = Math.min(15000, Math.round(backoff * 1.6));
        } else {
          const cur = await getConfig();
          if (!cur.connected || cur.paused) break;
        }
      } finally {
        clearTimeout(kill);
        if (watchAbort === ctrl) watchAbort = null;
      }
    }
    if (generation === watchGeneration) watchRunning = false;
  })();
}

// ---------- status ----------

async function updateBadge(cfg) {
  try {
    if (!cfg || !cfg.connected) { await chrome.action.setBadgeText({ text: '' }); return; }
    if (cfg.paused) { await chrome.action.setBadgeText({ text: 'II' }); await chrome.action.setBadgeBackgroundColor({ color: '#8a5a00' }); return; }
    if (cfg.lastError) { await chrome.action.setBadgeText({ text: '!' }); await chrome.action.setBadgeBackgroundColor({ color: '#b3261e' }); return; }
    await chrome.action.setBadgeText({ text: '' });
  } catch { /* ignore */ }
}

export async function status() {
  const cfg = await getConfig();
  const remote = await getRemote();
  const archive = await getHistoryArchive();
  let bookmarks = { urls: 0, folders: 0 };
  try { bookmarks = countBookmarkNodes(await buildBookmarkTree()); } catch { /* ignore */ }
  let localExtensions = [];
  try { localExtensions = await listLocalExtensions(); } catch { /* ignore */ }
  const pendingRaw = await chrome.storage.local.get('hs.pendingHistory');
  const pendingHistory = Array.isArray(pendingRaw['hs.pendingHistory']) ? pendingRaw['hs.pendingHistory'].length : 0;
  const lastErrRaw = await chrome.storage.local.get(['hs.lastDecryptError', 'hs.lastEnvelopeError']);
  return {
    ok: true,
    version: chrome.runtime.getManifest().version,
    extensionId: chrome.runtime.id,
    connected: !!cfg.connected,
    paused: !!cfg.paused,
    serverUrl: cfg.serverUrl,
    username: cfg.username,
    userId: cfg.userId,
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    lastSeq: cfg.lastSeq || 0,
    lastSyncAt: cfg.lastSyncAt || 0,
    lastError: cfg.lastError || '',
    lastErrorKey: cfg.lastErrorKey || '',
    lastErrorParams: cfg.lastErrorParams || null,
    prefs: cfg.prefs,
    pqPaired: cfg.pqPaired || {},
    serverInfo: cfg.serverInfo || null,
    syncing: !!syncPromise,
    watching: watchRunning,
    bootstrapped: await isBootstrapped(),
    local: {
      bookmarks,
      historyArchive: archive.length,
      pendingHistory,
      extensions: localExtensions.length,
      readingListAvailable: C.readingListAvailable(),
      platform: platformName(),
    },
    remote: {
      openTabDevices: Object.keys(remote.openTabs || {}).length,
      liveTabDevices: Object.keys(remote.liveTabs || {}).length,
      sessionDevices: Object.keys(remote.sessionsCurrent || {}).length,
      extensionDevices: Object.keys(remote.extensions || {}).length,
      extensionSettings: Object.keys(remote.extensionSettings || {}).length,
      hasReadingList: !!remote.readingList,
      hasSettings: !!remote.settings,
    },
    errors: {
      decrypt: lastErrRaw['hs.lastDecryptError'] || null,
      envelope: lastErrRaw['hs.lastEnvelopeError'] || null,
    },
  };
}

// ---------- pref changes / pause ----------

export async function setPaused(paused) {
  const cfg = await patchConfig({ paused: !!paused });
  await updateBadge(cfg);
  if (paused) { stopWatch(); }
  else { restartWatch(); await syncNow().catch(() => {}); }
  return await status();
}

export async function setPrefs(patch) {
  const before = await getConfig();
  const cfg = await patchConfig({ prefs: { ...before.prefs, ...(patch || {}) } });
  const dirty = [];
  const mapToggle = {
    bookmarks: 'bookmarks', history: 'history', openTabs: 'open_tabs',
    tabGroups: 'tab_groups', sessions: 'sessions', extensions: 'extensions',
    readingList: 'reading_list', settings: 'settings',
  };
  for (const [pref, col] of Object.entries(mapToggle)) {
    if (patch && Object.prototype.hasOwnProperty.call(patch, pref) && !!patch[pref]) dirty.push(col);
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'liveTabs')) {
    if (patch.liveTabs) dirty.push('live_tabs');
    else {
      await Tabs.closeAllMirrors().catch(() => {});
      dirty.push('live_tabs');
    }
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'liveTabsMode') && cfg.prefs.liveTabs) dirty.push('live_tabs');
  if (dirty.length) {
    const list = await getDirty();
    for (const c of dirty) if (!list.includes(c)) list.push(c);
    await setDirty(list);
    scheduleFlush(250);
  }
  // Enabling live tabs on this device should not silently re-enable mismatched mirrors; watch handles remote.
  return await status();
}

// ---------- send tab / PQ pairing / versions / extension settings ----------

export async function sendTabToDevice(toDevice, tab) {
  const cfg = await getConfig();
  if (!cfg.connected) throw LError('err.notConnected');
  if (!cfg.prefs.sendTab) throw LError('err.sendTabDisabled');
  if (!toDevice) throw LError('err.targetDeviceMissing');
  const info = Tabs.activeTabInfo(tab || {});
  if (!isHttpUrl(info.url)) throw LError('err.noValidTab');
  const adk = b64ToBytes(cfg.adk);
  const data = await Crypto.sealCollection(adk, 'send_tab', info);
  const api = new Api(cfg.serverUrl, cfg.token);
  await api.sendInbox(toDevice, 'send_tab', data, 7 * 24 * 3600);
  return { ok: true };
}

export async function sendCurrentTab(toDevice) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return await sendTabToDevice(toDevice, tabs && tabs[0]);
}

export async function pqPairDevice(toDeviceId) {
  const cfg = await getConfig();
  if (!cfg.connected) throw LError('err.notConnected');
  if (!toDeviceId || toDeviceId === cfg.deviceId) throw LError('err.chooseAnotherDevice');
  const api = new Api(cfg.serverUrl, cfg.token);
  const res = await api.getDevices();
  const target = (res.devices || []).find((d) => d.id === toDeviceId);
  if (!target) throw LError('err.targetDeviceNotFound');
  const adk = b64ToBytes(cfg.adk);
  const env = await Crypto.makeHybridEnvelope(adk, { x25519Pub: target.x25519Pub, mlkemPub: target.mlkemPub });
  await api.createEnvelope({ to: toDeviceId, ...env });
  return { ok: true, to: toDeviceId, alg: env.alg };
}

export async function listDevices() {
  const cfg = await getConfig();
  if (!cfg.connected) return { devices: [] };
  const api = new Api(cfg.serverUrl, cfg.token);
  const res = await api.getDevices();
  return { devices: res.devices || [], pqPaired: cfg.pqPaired || {}, currentDeviceId: cfg.deviceId };
}

export async function revokeDevice(deviceId) {
  const cfg = await getConfig();
  const api = new Api(cfg.serverUrl, cfg.token);
  const res = await api.deleteDevice(deviceId);
  if (deviceId === cfg.deviceId) return await logoutAccount();
  return { ok: true, current: !!res.current };
}

export async function createVersion(collection, label) {
  const cfg = await getConfig();
  if (!cfg.connected) throw LError('err.notConnected');
  const adk = b64ToBytes(cfg.adk);
  const api = new Api(cfg.serverUrl, cfg.token);
  const { data } = await C.buildVersionSnapshot(cfg, adk, collection);
  const snap = await api.createSnapshot(collection, clampString(label || t('label.manualVersion'), 160), data);
  // Keep the newest 30 versions per collection.
  try {
    const list = await api.listSnapshots(collection);
    for (const old of ((list && list.snapshots) || []).slice(30)) await api.deleteSnapshot(old.id).catch(() => {});
  } catch { /* ignore */ }
  return snap;
}

export async function listVersions(collection) {
  const cfg = await getConfig();
  if (!cfg.connected) return { snapshots: [] };
  const api = new Api(cfg.serverUrl, cfg.token);
  const res = await api.listSnapshots(collection || '');
  return { snapshots: (res && res.snapshots) || [] };
}

export async function restoreVersion(id) {
  const cfg = await getConfig();
  if (!cfg.connected) throw LError('err.notConnected');
  const adk = b64ToBytes(cfg.adk);
  const api = new Api(cfg.serverUrl, cfg.token);
  const snap = await api.getSnapshot(id);
  const payload = await Crypto.openCollection(adk, snap.collection, snap.data);
  const message = await C.restoreSnapshotPayload(cfg, api, adk, snap.collection, payload);
  if (['bookmarks', 'settings', 'reading_list', 'tab_groups', 'open_tabs'].includes(snap.collection)) {
    await addDirtyNow(snap.collection);
    try { await syncNow(); } catch { /* stored lastError */ }
  }
  return { ok: true, message, collection: snap.collection };
}

export async function deleteVersion(id) {
  const cfg = await getConfig();
  const api = new Api(cfg.serverUrl, cfg.token);
  await api.deleteSnapshot(id);
  return { ok: true };
}

export async function uploadExtensionSettings(payload) {
  const cfg = await getConfig();
  if (!cfg.connected) throw LError('err.notConnected');
  const adk = b64ToBytes(cfg.adk);
  const api = new Api(cfg.serverUrl, cfg.token);
  return await C.uploadExtensionSettings(cfg, api, adk, payload);
}

export async function saveProfilePrefs(prefs) {
  const clean = await C.saveProfilePrefs(prefs || {});
  return { prefs: clean, ts: Date.now() };
}

export async function historyBackfill(days = 90) {
  const res = await C.backfillLocalHistory(Number(days) || 90);
  if (res.added > 0) {
    await addDirtyNow('history');
    await syncNow().catch(() => {});
  }
  return res;
}

export async function searchHistory(query, opts = {}) {
  return await C.searchHistoryArchive(query, opts);
}

export async function getRemoteState() {
  return await getRemote();
}

export async function syncSettingsIfChanged() {
  // Captures supported browser privacy settings; only marks dirty when they changed.
  const cfg = await getConfig();
  if (!cfg.connected || !cfg.prefs.settings || cfg.paused) return false;
  try {
    const privacy = await C.capturePrivacy();
    const hash = await Crypto.sha256Hex(JSON.stringify({ privacy, prefs: cfg.prefs }));
    const raw = await chrome.storage.local.get('hs.settingsLast');
    if (raw['hs.settingsLast'] === hash) return false;
    await chrome.storage.local.set({ 'hs.settingsLast': hash });
    await addDirtyNow('settings');
    scheduleFlush(300);
    return true;
  } catch { return false; }
}

export { ApiError };
