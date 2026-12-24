// chrome.storage.local helpers and default extension state.
import { DEFAULT_PREFS } from './util.js';

const KEY_CONFIG = 'hs.config';
const KEY_REMOTE = 'hs.remote';
const KEY_HISTORY = 'hs.historyArchive';
const KEY_HISTORY_SEEN = 'hs.historySeen';
const KEY_DIRTY = 'hs.dirty';

export function defaultConfig() {
  return {
    serverUrl: '',
    username: '',
    userId: '',
    deviceId: '',
    deviceName: '',
    token: '',
    authKey: '',
    salt: '',
    adk: '',
    deviceKeys: null,
    connected: false,
    paused: false,
    lastSeq: 0,
    lastSyncAt: 0,
    lastError: '',
    lastErrorKey: '',
    lastErrorParams: null,
    prefs: { ...DEFAULT_PREFS },
    pqPaired: {},
    serverInfo: null,
    invite: '',
    createdAt: 0,
  };
}

function mergeConfig(base, extra) {
  const out = { ...base, ...(extra || {}) };
  out.prefs = { ...DEFAULT_PREFS, ...((base && base.prefs) || {}), ...((extra && extra.prefs) || {}) };
  out.pqPaired = { ...((base && base.pqPaired) || {}), ...((extra && extra.pqPaired) || {}) };
  return out;
}

export async function getConfig() {
  const raw = await chrome.storage.local.get(KEY_CONFIG);
  return mergeConfig(defaultConfig(), raw[KEY_CONFIG]);
}

export async function setConfig(cfg) {
  const merged = mergeConfig(defaultConfig(), cfg);
  await chrome.storage.local.set({ [KEY_CONFIG]: merged });
  return merged;
}

export async function patchConfig(patch) {
  const cfg = await getConfig();
  const next = mergeConfig(cfg, typeof patch === 'function' ? patch(cfg) : patch);
  await chrome.storage.local.set({ [KEY_CONFIG]: next });
  return next;
}

export async function clearAccountConfig() {
  const cfg = await getConfig();
  const fresh = defaultConfig();
  fresh.serverUrl = cfg.serverUrl;
  fresh.prefs = cfg.prefs;
  fresh.deviceKeys = cfg.deviceKeys;
  fresh.deviceId = cfg.deviceId;
  fresh.deviceName = cfg.deviceName;
  await setConfig(fresh);
  await chrome.storage.local.remove([KEY_REMOTE, KEY_HISTORY, KEY_HISTORY_SEEN, KEY_DIRTY]);
  return fresh;
}

export function defaultRemote() {
  return {
    openTabs: {},       // deviceId -> {deviceName, ts, tabs, groups}
    liveTabs: {},       // deviceId -> {deviceName, ts, tabs, groups, mode}
    sessionsCurrent: {},// deviceId -> {deviceName, ts, windows}
    extensions: {},     // deviceId -> {deviceName, ts, extensions}
    extensionSettings: {}, // extId -> {name, label, data, deviceId, deviceName, ts}
    readingList: null,  // {deviceId, ts, entries}
    settings: null,     // {deviceId, ts, ...}
    devices: {},        // cached device names from server
  };
}

export async function getRemote() {
  const raw = await chrome.storage.local.get(KEY_REMOTE);
  return { ...defaultRemote(), ...(raw[KEY_REMOTE] || {}) };
}

export async function setRemote(remote) {
  await chrome.storage.local.set({ [KEY_REMOTE]: remote });
}

export async function updateRemote(fn) {
  const remote = await getRemote();
  const next = (await fn(remote)) || remote;
  await setRemote(next);
  return next;
}

export async function getHistoryArchive() {
  const raw = await chrome.storage.local.get(KEY_HISTORY);
  return Array.isArray(raw[KEY_HISTORY]) ? raw[KEY_HISTORY] : [];
}

export async function setHistoryArchive(entries) {
  await chrome.storage.local.set({ [KEY_HISTORY]: entries });
}

export async function getHistorySeen() {
  const raw = await chrome.storage.local.get(KEY_HISTORY_SEEN);
  return raw[KEY_HISTORY_SEEN] && typeof raw[KEY_HISTORY_SEEN] === 'object' ? raw[KEY_HISTORY_SEEN] : {};
}

export async function setHistorySeen(seen) {
  await chrome.storage.local.set({ [KEY_HISTORY_SEEN]: seen });
}

export async function getDirty() {
  const raw = await chrome.storage.local.get(KEY_DIRTY);
  return Array.isArray(raw[KEY_DIRTY]) ? raw[KEY_DIRTY] : [];
}

export async function setDirty(list) {
  await chrome.storage.local.set({ [KEY_DIRTY]: Array.from(new Set(list)) });
}
