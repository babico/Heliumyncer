// Open tabs, live tab mirroring, tab groups, sessions and send-tab helpers.
import { isHttpUrl, uuid } from './util.js';
import { LError } from './i18n.js';

let suppressUntil = 0;
export function suppressTabEvents(ms = 1500) {
  suppressUntil = Math.max(suppressUntil, Date.now() + ms);
}
export function isTabEventSuppressed() {
  return Date.now() < suppressUntil;
}

async function sessionGet(key, fallback) {
  try {
    const r = await chrome.storage.session.get(key);
    if (r && r[key] !== undefined) return r[key];
  } catch { /* storage.session unavailable */ }
  try {
    const r = await chrome.storage.local.get(key);
    return r[key] !== undefined ? r[key] : fallback;
  } catch { return fallback; }
}

async function sessionSet(key, value) {
  try {
    await chrome.storage.session.set({ [key]: value });
    return;
  } catch { /* fall through */ }
  try { await chrome.storage.local.set({ [key]: value }); } catch { /* ignore */ }
}

export async function getMirrorWindows() {
  return (await sessionGet('hs.mirrorWindows', {})) || {};
}
async function setMirrorWindows(map) { await sessionSet('hs.mirrorWindows', map); }

export async function isMirrorWindow(windowId) {
  const map = await getMirrorWindows();
  return Object.values(map).includes(windowId);
}

export async function getTabGroupsMap() {
  const out = {};
  try {
    const groups = await chrome.tabGroups.query({});
    for (const g of groups) out[g.id] = g;
  } catch { /* tabGroups unavailable */ }
  return out;
}

function serializeTab(t, w, group, wIndex, tabIndex) {
  const url = t.url || t.pendingUrl || '';
  const g = t.groupId != null && t.groupId >= 0 ? group[t.groupId] : null;
  return {
    key: `${w.id}:${t.id}`,
    url,
    title: t.title || '',
    pinned: !!t.pinned,
    active: !!t.active,
    index: tabIndex,
    windowIndex: wIndex,
    groupKey: g ? String(g.id) : null,
    groupTitle: g ? (g.title || '') : '',
    groupColor: g ? (g.color || 'grey') : 'grey',
    groupCollapsed: g ? !!g.collapsed : false,
  };
}

export function groupsFromTabs(tabs) {
  const map = new Map();
  for (const t of tabs || []) {
    if (!t.groupKey) continue;
    let g = map.get(t.groupKey);
    if (!g) {
      g = { key: t.groupKey, title: t.groupTitle || '', color: t.groupColor || 'grey', collapsed: !!t.groupCollapsed, tabs: [] };
      map.set(t.groupKey, g);
    }
    g.tabs.push({ url: t.url, title: t.title, pinned: !!t.pinned });
  }
  return [...map.values()];
}

export async function getNormalWindows(excludeMirrors = true) {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  if (!excludeMirrors) return wins;
  let mirrorSet = new Set();
  try { mirrorSet = new Set(Object.values(await getMirrorWindows())); } catch { /* ignore */ }
  return wins.filter((w) => !mirrorSet.has(w.id));
}

function isSyncableUrl(url) {
  return isHttpUrl(url) || /^file:\/\//i.test(url || '');
}

export async function captureOpenTabsSnapshot(deviceId, deviceName) {
  const wins = await getNormalWindows(true);
  const groupMap = await getTabGroupsMap();
  const tabs = [];
  wins.forEach((w, wi) => {
    (w.tabs || []).forEach((t, ti) => {
      const url = t.url || t.pendingUrl || '';
      if (!isSyncableUrl(url)) return;
      tabs.push(serializeTab(t, w, groupMap, wi, ti));
    });
  });
  return {
    deviceId, deviceName, ts: Date.now(),
    tabs, groups: groupsFromTabs(tabs),
  };
}

export async function captureTabGroups(deviceId, deviceName) {
  const snap = await captureOpenTabsSnapshot(deviceId, deviceName);
  return { deviceId, deviceName, ts: snap.ts, groups: snap.groups };
}

export async function captureLiveTabs(deviceId, deviceName, mode) {
  if (!mode || mode === 'off') {
    return { deviceId, deviceName, ts: Date.now(), mode: 'off', tabs: [], groups: [] };
  }
  const wins = await getNormalWindows(true);
  const win = wins.find((w) => w.focused) || wins[0];
  if (!win) return { deviceId, deviceName, ts: Date.now(), mode, tabs: [], groups: [] };
  const groupMap = await getTabGroupsMap();
  const all = [];
  (win.tabs || []).forEach((t, ti) => {
    const url = t.url || t.pendingUrl || '';
    if (!isSyncableUrl(url)) return;
    // Never mirror our own extension pages.
    if (url.startsWith('chrome-extension://')) return;
    all.push(serializeTab(t, win, groupMap, 0, ti));
  });
  const tabs = mode === 'pinned_grouped'
    ? all.filter((t) => t.pinned || t.groupKey)
    : all;
  return { deviceId, deviceName, ts: Date.now(), mode, tabs, groups: groupsFromTabs(tabs) };
}

// ---------- live mirror ----------

export async function closeMirror(deviceId) {
  const map = await getMirrorWindows();
  const winId = map[deviceId];
  if (winId != null) {
    try { await chrome.windows.remove(winId); } catch { /* already closed */ }
    delete map[deviceId];
    await setMirrorWindows(map);
  }
  const tabsMap = await sessionGet('hs.mirrorTabs', {});
  delete tabsMap[deviceId];
  await sessionSet('hs.mirrorTabs', tabsMap);
  const grpMap = await sessionGet('hs.mirrorGroups', {});
  delete grpMap[deviceId];
  await sessionSet('hs.mirrorGroups', grpMap);
}

export async function closeAllMirrors() {
  const map = await getMirrorWindows();
  for (const deviceId of Object.keys(map)) {
    await closeMirror(deviceId);
  }
}

// Reconciles a single hidden mirror window for a remote device.
export async function mirrorLiveState(deviceId, state) {
  if (!state || state.mode === 'off' || state.mode === 'disabled' || !Array.isArray(state.tabs)) {
    await closeMirror(deviceId);
    return;
  }
  const remoteTabs = state.tabs.filter((t) => isHttpUrl(t.url));
  if (!remoteTabs.length) {
    await closeMirror(deviceId);
    return;
  }
  suppressTabEvents(2500);
  let winMap = await getMirrorWindows();
  let winId = winMap[deviceId];
  if (winId != null) {
    try { await chrome.windows.get(winId); } catch { winId = null; delete winMap[deviceId]; }
  }
  if (winId == null) {
    let created;
    try {
      created = await chrome.windows.create({ url: remoteTabs[0].url, focused: false, type: 'normal' });
    } catch { return; }
    winId = created.id;
    winMap[deviceId] = winId;
    await setMirrorWindows(winMap);
  }
  let win;
  try { win = await chrome.windows.get(winId, { populate: true }); } catch { return; }
  let localTabs = win.tabs || [];
  const tabsMap = await sessionGet('hs.mirrorTabs', {});
  const byKey = tabsMap[deviceId] || {};
  const firstKey = remoteTabs[0].key;
  if (!byKey[firstKey] && localTabs.length) {
    // The window was just created with the first URL, or has an untracked initial tab.
    const untracked = localTabs.find((lt) => !Object.values(byKey).includes(lt.id));
    if (untracked) byKey[firstKey] = untracked.id;
  }
  const remoteKeys = new Set(remoteTabs.map((t) => t.key));
  for (const key of Object.keys(byKey)) {
    if (!remoteKeys.has(key)) {
      try { await chrome.tabs.remove(byKey[key]); } catch { /* gone */ }
      delete byKey[key];
    }
  }
  const mapped = new Set(Object.values(byKey));
  for (const lt of localTabs) {
    if (!mapped.has(lt.id)) {
      try { await chrome.tabs.remove(lt.id); } catch { /* gone */ }
    }
  }
  // Create or update tabs in remote order.
  for (const rt of remoteTabs) {
    let tabId = byKey[rt.key];
    if (tabId != null) {
      let cur = null;
      try { cur = await chrome.tabs.get(tabId); } catch { cur = null; }
      if (!cur) { delete byKey[rt.key]; tabId = null; }
      else {
        const upd = {};
        if (isHttpUrl(rt.url) && cur.url !== rt.url) upd.url = rt.url;
        if (!!cur.pinned !== !!rt.pinned) upd.pinned = !!rt.pinned;
        if (Object.keys(upd).length) {
          try { await chrome.tabs.update(tabId, upd); } catch { /* ignore */ }
        }
      }
    }
    if (tabId == null) {
      try {
        const created = await chrome.tabs.create({ windowId: winId, url: rt.url, pinned: !!rt.pinned, active: false });
        byKey[rt.key] = created.id;
      } catch { /* ignore */ }
    }
  }
  // Groups.
  const groupDefs = new Map();
  for (const rt of remoteTabs) {
    const tabId = byKey[rt.key];
    if (!tabId) continue;
    if (!rt.groupKey) {
      try { await chrome.tabs.ungroup([tabId]); } catch { /* not grouped */ }
      continue;
    }
    let g = groupDefs.get(rt.groupKey);
    if (!g) {
      g = { title: rt.groupTitle || '', color: rt.groupColor || 'grey', collapsed: !!rt.groupCollapsed, tabIds: [] };
      groupDefs.set(rt.groupKey, g);
    }
    g.tabIds.push(tabId);
  }
  const allGroupMaps = await sessionGet('hs.mirrorGroups', {});
  const gmap = allGroupMaps[deviceId] || {};
  for (const [gk, g] of groupDefs) {
    if (!g.tabIds.length) continue;
    try {
      let gid = gmap[gk];
      if (gid != null) {
        try { await chrome.tabGroups.get(gid); } catch { gid = null; }
      }
      if (gid == null) {
        gid = await chrome.tabs.group({ tabIds: g.tabIds, createProperties: { windowId: winId } });
        gmap[gk] = gid;
      } else {
        try { await chrome.tabs.group({ tabIds: g.tabIds, groupId: gid }); } catch { /* ignore */ }
      }
      try {
        await chrome.tabGroups.update(gid, {
          title: g.title || undefined,
          color: ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'].includes(g.color) ? g.color : 'grey',
          collapsed: !!g.collapsed,
        });
      } catch { /* ignore */ }
    } catch { /* ignore */ }
  }
  tabsMap[deviceId] = byKey;
  await sessionSet('hs.mirrorTabs', tabsMap);
  allGroupMaps[deviceId] = gmap;
  await sessionSet('hs.mirrorGroups', allGroupMaps);
  suppressTabEvents(1800);
}

// ---------- sessions ----------

export async function captureCurrentSession(deviceId, deviceName) {
  const wins = await getNormalWindows(true);
  const groupMap = await getTabGroupsMap();
  const windows = [];
  for (const w of wins) {
    const tabs = [];
    for (const t of w.tabs || []) {
      const url = t.url || t.pendingUrl || '';
      if (!isSyncableUrl(url)) continue;
      const g = t.groupId != null && t.groupId >= 0 ? groupMap[t.groupId] : null;
      tabs.push({
        url, title: t.title || '', pinned: !!t.pinned,
        groupTitle: g ? (g.title || '') : '',
        groupColor: g ? (g.color || 'grey') : 'grey',
        groupCollapsed: g ? !!g.collapsed : false,
      });
    }
    if (tabs.length) windows.push({ focused: !!w.focused, tabs });
  }
  return { deviceId, deviceName, ts: Date.now(), kind: 'current', windows };
}

export async function restoreSessionPayload(payload) {
  if (!payload || !Array.isArray(payload.windows)) throw LError('err.invalidSessionData');
  let restored = 0;
  for (const win of payload.windows.slice(0, 20)) {
    const tabs = (win.tabs || []).filter((t) => isHttpUrl(t.url));
    if (!tabs.length) continue;
    let createdWin;
    try { createdWin = await chrome.windows.create({ url: tabs[0].url, focused: false }); } catch { continue; }
    const tabIds = [];
    const firstTab = (createdWin.tabs && createdWin.tabs[0]) || null;
    tabIds.push(firstTab ? firstTab.id : null);
    for (let i = 1; i < tabs.length; i++) {
      try {
        const c = await chrome.tabs.create({ windowId: createdWin.id, url: tabs[i].url, pinned: !!tabs[i].pinned, active: false });
        tabIds.push(c.id);
      } catch { tabIds.push(null); }
    }
    if (tabs[0].pinned && tabIds[0]) {
      try { await chrome.tabs.update(tabIds[0], { pinned: true }); } catch { /* ignore */ }
    }
    const groupDefs = new Map();
    tabs.forEach((t, i) => {
      if (!t.groupTitle || !tabIds[i]) return;
      const key = (t.groupTitle || '') + '|' + (t.groupColor || 'grey');
      let g = groupDefs.get(key);
      if (!g) {
        g = { title: t.groupTitle, color: t.groupColor || 'grey', collapsed: !!t.groupCollapsed, ids: [] };
        groupDefs.set(key, g);
      }
      g.ids.push(tabIds[i]);
    });
    for (const g of groupDefs.values()) {
      try {
        const gid = await chrome.tabs.group({ tabIds: g.ids, createProperties: { windowId: createdWin.id } });
        await chrome.tabGroups.update(gid, {
          title: g.title || undefined,
          color: ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'].includes(g.color) ? g.color : 'grey',
          collapsed: !!g.collapsed,
        });
      } catch { /* ignore */ }
    }
    restored++;
  }
  return restored;
}

// ---------- send tab ----------

export function activeTabInfo(tab) {
  return {
    kind: 'send_tab', v: 1,
    url: (tab && (tab.url || tab.pendingUrl)) || '',
    title: (tab && tab.title) || '',
    sentAt: Date.now(),
  };
}

export async function openSentTab(payload) {
  if (!payload || !isHttpUrl(payload.url)) return false;
  try {
    await chrome.tabs.create({ url: payload.url, active: true });
    return true;
  } catch { return false; }
}
