// Heliumyncer options / dashboard UI.
import {
  escapeHtml, formatBytes, formatTime, relativeTime, isHttpUrl, b64ToBytes,
  bytesToB64, isZipB64, isZipBytes,
} from './lib/util.js';
import {
  initI18n, applyStaticI18n, setLang, getLang, setCachedLang, t, statusErrorText, storedErrorText,
  collectionLabel, isSupportedLang, LANG_KEY, LError,
} from './lib/i18n.js';
import { crxInstallUrlFor, storeUrlFor, MAX_BULK_INSTALL } from './lib/extensions.js';
import {
  nativePing, prefsGet, prefsStage, pendingList, pendingClear,
  extExport, extReadAll, extWriteAll, extStage,
} from './lib/native.js';

const $ = (id) => document.getElementById(id);

// Kept under the server's 8 MB encrypted entry limit after base64 + metadata.
const MAX_HELPER_ZIP_BYTES = 6 * 1024 * 1024 - 8192;

function errText(e) {
  if (e && e.i18nKey) {
    const val = t(e.i18nKey, e.i18nParams || null);
    if (val !== e.i18nKey) return val;
  }
  return (e && e.message) || String(e);
}

function registrationLabel(value) {
  const key = 'registration.' + value;
  const val = t(key);
  return val === key ? String(value) : val;
}

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error(t('err.noBackgroundResponse'));
  if (!res.ok) {
    const err = res.error || {};
    const e = new Error(err.message || t('err.operationFailed'));
    e.code = err.code;
    e.status = err.status;
    if (err.i18nKey) { e.i18nKey = err.i18nKey; e.i18nParams = err.i18nParams || null; }
    throw e;
  }
  return res.data;
}

const S = {
  status: null,
  remote: null,
  devicesData: null,
  localExts: [],
  authMode: 'login',
  section: 'overview',
  serverPreview: null,
  sessionVersions: [],
  versions: [],
  missingExts: new Map(),
  sessionCurrentMap: new Map(),
  native: { checked: false, available: false, info: null, error: '' },
  pending: { prefs: false, extensions: [] },
};

const PREF_DEFS = [
  { key: 'bookmarks', label: 'pref.bookmarks.label', desc: 'pref.bookmarks.desc' },
  { key: 'history', label: 'pref.history.label', desc: 'pref.history.desc' },
  { key: 'openTabs', label: 'pref.openTabs.label', desc: 'pref.openTabs.desc' },
  { key: 'sendTab', label: 'pref.sendTab.label', desc: 'pref.sendTab.desc' },
  { key: 'liveTabs', label: 'pref.liveTabs.label', desc: 'pref.liveTabs.desc' },
  { key: 'tabGroups', label: 'pref.tabGroups.label', desc: 'pref.tabGroups.desc' },
  { key: 'sessions', label: 'pref.sessions.label', desc: 'pref.sessions.desc' },
  { key: 'extensions', label: 'pref.extensions.label', desc: 'pref.extensions.desc' },
  { key: 'extensionSettings', label: 'pref.extensionSettings.label', desc: 'pref.extensionSettings.desc' },
  { key: 'readingList', label: 'pref.readingList.label', desc: 'pref.readingList.desc' },
  { key: 'settings', label: 'pref.settings.label', desc: 'pref.settings.desc' },
  { key: 'versions', label: 'pref.versions.label', desc: 'pref.versions.desc' },
];

const PUBLISH_DEFS = [
  ['bookmarks', 'col.bookmarks'], ['history', 'col.history'], ['open_tabs', 'col.open_tabs'],
  ['live_tabs', 'col.live_tabs'], ['tab_groups', 'col.tab_groups'], ['sessions', 'col.sessions'],
  ['extensions', 'col.extensions'], ['reading_list', 'col.reading_list'], ['settings', 'col.settings'],
];

function flash(text, kind = '') {
  const el = $('msg');
  if (!text) { el.className = 'msg hidden'; el.textContent = ''; return; }
  el.className = 'msg ' + kind;
  el.textContent = text;
  clearTimeout(flash._t);
  flash._t = setTimeout(() => { el.className = 'msg hidden'; el.textContent = ''; }, 4500);
}

function setMsg(id, text, kind = '') {
  const el = $(id);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'hint' + (kind ? ' ' + kind : '');
}

function deviceNameById(id) {
  const d = (S.devicesData && S.devicesData.devices || []).find((x) => x.id === id);
  return d ? d.name : id;
}

// ---------- navigation ----------

function showSection(name) {
  const connected = !!(S.status && S.status.connected);
  const valid = ['overview', 'connect', 'sync', 'history', 'tabs', 'sessions', 'extensions', 'extsettings', 'reading', 'settings', 'versions', 'devices', 'about'];
  if (!valid.includes(name)) name = connected ? 'overview' : 'connect';
  if (!connected && !['connect', 'about'].includes(name)) name = 'connect';
  S.section = name;
  document.querySelectorAll('.section').forEach((el) => el.classList.add('hidden'));
  const sec = $('section-' + name);
  if (sec) sec.classList.remove('hidden');
  document.querySelectorAll('#nav .nav-item').forEach((b) => b.classList.toggle('active', b.getAttribute('data-section') === name));
  try { history.replaceState(null, '', '#' + name); } catch { /* ignore */ }
  onSectionShown(name).catch(() => {});
}

async function onSectionShown(name) {
  if (!S.status || !S.status.connected) return;
  if (name === 'history') await loadHistory();
  if (name === 'versions') await loadVersions();
  if (name === 'sessions') await loadSessionVersions();
  if (name === 'reading') await loadReading();
  if (name === 'settings') await loadSettingsSection();
  if (name === 'extsettings') await loadExtSettingsSection();
  if (name === 'extensions') await loadExtensionsSection();
}

// ---------- render: sidebar / connect / overview ----------

function renderSidebar() {
  const st = S.status;
  $('sidebarSub').textContent = (st.serverInfo && st.serverInfo.version ? t('sidebar.serverVersion', { version: st.serverInfo.version }) : 'v' + st.version);
  const pill = $('sidebarStatus');
  if (st.connected) {
    pill.textContent = `${st.username}@${st.serverUrl.replace(/^https?:\/\//, '')}`;
    pill.className = 'pill ' + (st.paused ? 'warn' : st.lastError ? 'err' : 'ok');
  } else {
    pill.textContent = t('status.notConnected');
    pill.className = 'pill';
  }
}

function renderConnect() {
  const st = S.status;
  const box = $('accountBox'), cbox = $('connectBox');
  if (st.connected) {
    box.classList.remove('hidden'); cbox.classList.add('hidden');
    $('accServer').textContent = st.serverUrl;
    $('accUser').textContent = st.username;
    $('accDevice').textContent = st.deviceName;
    $('accDeviceId').textContent = st.deviceId;
    $('accPauseBtn').textContent = st.paused ? t('action.resume') : t('action.pause');
    $('overviewError').textContent = statusErrorText(st);
    $('overviewError').classList.toggle('hidden', !st.lastError);
  } else {
    box.classList.add('hidden'); cbox.classList.remove('hidden');
    if (!$('serverUrl').value && st.serverUrl) $('serverUrl').value = st.serverUrl;
    if (!$('loginDevice').value) $('loginDevice').value = st.deviceName || t('placeholder.deviceName');
    if (!$('regDevice').value) $('regDevice').value = st.deviceName || t('placeholder.deviceName');
  }
  $('authLogin').classList.toggle('hidden', S.authMode !== 'login');
  $('authRegister').classList.toggle('hidden', S.authMode !== 'register');
  document.querySelectorAll('.auth-tab').forEach((b) => b.classList.toggle('active', b.getAttribute('data-auth') === S.authMode));
}

function renderOverview() {
  const st = S.status;
  const remote = S.remote || {};
  const openDevices = Object.keys(remote.openTabs || {}).filter((id) => id !== st.deviceId).length;
  const liveDevices = Object.keys(remote.liveTabs || {}).filter((id) => id !== st.deviceId).length;
  const stats = [
    { label: t('overview.stats.status'), value: st.paused ? t('status.paused') : st.lastError ? t('status.error') : t('status.connected'), cls: st.paused ? '' : st.lastError ? '' : 'good' },
    { label: t('overview.stats.lastSync'), value: st.lastSyncAt ? relativeTime(st.lastSyncAt) : t('time.never'), small: true },
    { label: t('overview.stats.thisDevice'), value: st.deviceName, small: true },
    { label: t('overview.stats.server'), value: st.serverUrl.replace(/^https?:\/\//, ''), small: true },
    { label: t('overview.stats.bookmarks'), value: t('overview.stats.bookmarksValue', { urls: st.local.bookmarks.urls, folders: st.local.bookmarks.folders }), small: true },
    { label: t('overview.stats.historyArchive'), value: t('overview.stats.records', { count: st.local.historyArchive }) + (st.local.pendingHistory ? ' · ' + t('overview.stats.pendingUpload', { count: st.local.pendingHistory }) : ''), small: true },
    { label: t('overview.stats.localExtensions'), value: String(st.local.extensions), small: true },
    { label: t('overview.stats.remoteTabs'), value: t('overview.stats.remoteTabsValue', { devices: openDevices, live: liveDevices }), small: true },
    { label: t('overview.stats.remoteExtensions'), value: t('overview.stats.devicesCount', { count: Object.keys(remote.extensions || {}).length }), small: true },
    { label: t('overview.stats.versions'), value: t('overview.stats.encryptedSnapshot'), small: true },
    { label: t('overview.stats.encryption'), value: t('overview.stats.encryptionValue'), small: true },
  ];
  $('overviewStats').innerHTML = stats.map((s) => `<div class="stat ${s.cls || ''}"><div class="label">${escapeHtml(s.label)}</div><div class="value ${s.small ? 'small' : ''}">${escapeHtml(s.value)}</div></div>`).join('');
  $('ovPauseBtn').textContent = st.paused ? t('action.resume') : t('action.pause');
  $('overviewError').textContent = statusErrorText(st);
  $('overviewError').classList.toggle('hidden', !st.lastError);
  const errs = [];
  if (st.errors && st.errors.decrypt) errs.push(t('overview.decryptError', { seq: st.errors.decrypt.seq, collection: collectionLabel(st.errors.decrypt.collection), message: storedErrorText(st.errors.decrypt) }));
  if (st.errors && st.errors.envelope) errs.push(t('overview.envelopeError', { message: storedErrorText(st.errors.envelope) }));
  if (remote.readingList) errs.push(t('overview.readingListLastSync', { device: remote.readingList.deviceName, time: relativeTime(remote.readingList.ts) }));
  $('overviewErrors').textContent = errs.join(' · ');
}

// ---------- prefs ----------

function renderPrefs() {
  const prefs = (S.status && S.status.prefs) || {};
  $('prefsList').innerHTML = PREF_DEFS.map((p) => `
    <label class="pref-row">
      <input type="checkbox" class="pref-check" data-pref="${p.key}" ${prefs[p.key] ? 'checked' : ''}>
      <span><span class="pref-title">${escapeHtml(t(p.label))}</span><br><span class="pref-desc">${escapeHtml(t(p.desc))}</span></span>
    </label>`).join('');
  $('prefLiveMode').value = prefs.liveTabsMode || 'all';
  $('prefLiveMode').disabled = !prefs.liveTabs;
  $('prefsList').querySelectorAll('.pref-check').forEach((cb) => cb.addEventListener('change', async () => {
    const key = cb.getAttribute('data-pref');
    cb.disabled = true;
    try {
      await send('sync:prefs', { prefs: { [key]: cb.checked } });
      S.status = await send('status');
      S.remote = await send('remote:get');
      renderPrefs(); renderOverview();
      flash(t('toast.prefSaved'), 'ok');
    } catch (e) { flash(errText(e), 'err'); cb.checked = !cb.checked; }
    cb.disabled = false;
  }));
  $('publishButtons').innerHTML = PUBLISH_DEFS.map(([c, l]) => `<button class="btn small" data-publish="${c}">${escapeHtml(t(l))}</button>`).join('');
  $('publishButtons').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    const col = b.getAttribute('data-publish');
    b.disabled = true;
    try {
      await send('sync:markDirty', { collection: col });
      flash(t('toast.published', { collection: collectionLabel(col) }), 'ok');
      await refreshAfterChange();
    } catch (e) { flash(errText(e), 'err'); }
    b.disabled = false;
  }));
}

// ---------- history ----------

function renderHistoryDeviceOptions() {
  const sel = $('historyDevice');
  if (!sel) return;
  const cur = sel.value;
  const devices = (S.devicesData && S.devicesData.devices) || [];
  sel.innerHTML = `<option value="">${escapeHtml(t('history.allDevices'))}</option>` + devices.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}${d.current ? ' (' + escapeHtml(t('label.thisDevice')) + ')' : ''}</option>`).join('');
  sel.value = devices.some((d) => d.id === cur) ? cur : '';
}

async function loadHistory() {
  if (!S.status || !S.status.connected) return;
  const query = $('historyQuery').value;
  const device = $('historyDevice').value;
  const rows = await send('history:search', { query, opts: { device, limit: 300 } });
  $('historySummary').textContent = t('history.summary', { results: rows.length, archive: S.status.local.historyArchive, pending: S.status.local.pendingHistory });
  if (!rows.length) {
    $('historyResults').innerHTML = `<div class="empty">${escapeHtml(t('history.empty'))}</div>`;
    return;
  }
  const htmlRows = rows.map((r) => `
    <tr>
      <td>${escapeHtml(r.title || '—')}</td>
      <td><button class="url-btn" data-url="${escapeHtml(r.url)}">${escapeHtml(r.url)}</button></td>
      <td>${escapeHtml(r.deviceName || deviceNameById(r.deviceId) || '—')}</td>
      <td style="white-space:nowrap">${escapeHtml(formatTime(r.visitTime))}</td>
    </tr>`).join('');
  $('historyResults').innerHTML = `<table><thead><tr><th>${escapeHtml(t('table.title'))}</th><th>${escapeHtml(t('table.url'))}</th><th>${escapeHtml(t('table.device'))}</th><th>${escapeHtml(t('table.time'))}</th></tr></thead><tbody>${htmlRows}</tbody></table>`;
  $('historyResults').querySelectorAll('.url-btn').forEach((b) => b.addEventListener('click', () => {
    const url = b.getAttribute('data-url');
    if (isHttpUrl(url) || /^file:\/\//i.test(url)) chrome.tabs.create({ url, active: true });
  }));
}

// ---------- tabs / live ----------

function renderTabsSection() {
  const st = S.status;
  const remote = S.remote || {};
  const open = Object.values(remote.openTabs || {}).filter((d) => d.deviceId !== st.deviceId);
  if (!open.length) {
    $('openTabsContainer').innerHTML = `<div class="empty">${escapeHtml(t('tabs.noOpen'))}</div>`;
  } else {
    $('openTabsContainer').innerHTML = open.map((d) => {
      const tabs = d.tabs || [];
      const groups = d.groups || [];
      return `<div class="device-card">
        <div class="row between"><div class="name">${escapeHtml(d.deviceName || t('label.device'))}</div><div class="meta">${escapeHtml(t('tabs.tabCountMeta', { count: tabs.length, time: relativeTime(d.ts) }))}</div></div>
        ${groups.length ? '<div style="margin:6px 0">' + groups.map((g) => `<span class="chip">${escapeHtml(g.title || t('label.group'))} · ${(g.tabs || []).length}</span>`).join('') + '</div>' : ''}
        <div style="margin-top:6px">${tabs.slice(0, 80).map((tab) => `<div><button class="url-btn" data-url="${escapeHtml(tab.url || '')}">${escapeHtml(tab.title || tab.url || '')}</button>${tab.groupTitle ? ` <span class="chip">${escapeHtml(tab.groupTitle)}</span>` : ''}${tab.pinned ? ` <span class="chip">${escapeHtml(t('label.pinned'))}</span>` : ''}</div>`).join('')}</div>
      </div>`;
    }).join('');
  }
  const live = Object.values(remote.liveTabs || {}).filter((d) => d.deviceId !== st.deviceId);
  if (!live.length) {
    $('liveTabsContainer').innerHTML = `<div class="empty">${escapeHtml(t('tabs.noLive'))}</div>`;
  } else {
    const modeLabel = (mode) => (mode === 'off' ? t('liveMode.off') : (mode === 'pinned_grouped' ? t('liveMode.pinnedGroupedShort') : t('liveMode.all')));
    $('liveTabsContainer').innerHTML = live.map((d) => `<div class="device-card">
      <div class="row between"><div class="name">${escapeHtml(d.deviceName || t('label.device'))}</div><div class="meta">${escapeHtml(modeLabel(d.mode))} · ${escapeHtml(t('tabs.tabCountMeta', { count: (d.tabs || []).length, time: relativeTime(d.ts) }))}</div></div>
      <div style="margin-top:6px">${(d.tabs || []).slice(0, 40).map((tab) => `<div><button class="url-btn" data-url="${escapeHtml(tab.url || '')}">${escapeHtml(tab.title || tab.url || '')}</button>${tab.pinned ? ` <span class="chip">${escapeHtml(t('label.pinned'))}</span>` : ''}${tab.groupTitle ? ` <span class="chip">${escapeHtml(tab.groupTitle)}</span>` : ''}</div>`).join('')}</div>
    </div>`).join('');
  }
  document.querySelectorAll('#section-tabs .url-btn').forEach((b) => b.addEventListener('click', () => {
    const url = b.getAttribute('data-url');
    if (isHttpUrl(url) || /^file:\/\//i.test(url)) chrome.tabs.create({ url, active: true });
  }));
}

// ---------- sessions ----------

function renderCurrentSessions() {
  const st = S.status;
  const remote = S.remote || {};
  const sessions = Object.values(remote.sessionsCurrent || {}).filter((d) => d.deviceId !== st.deviceId);
  S.sessionCurrentMap = new Map(sessions.map((s) => [s.deviceId, s]));
  if (!sessions.length) {
    $('sessionsCurrentContainer').innerHTML = `<div class="empty">${escapeHtml(t('sessions.noCurrent'))}</div>`;
    return;
  }
  $('sessionsCurrentContainer').innerHTML = sessions.map((s) => {
    const wins = s.windows || [];
    const tabCount = wins.reduce((a, w) => a + ((w.tabs || []).length), 0);
    const preview = wins.slice(0, 3).map((w) => (w.tabs || []).slice(0, 4).map((t) => escapeHtml(t.title || t.url || '')).join(', ')).join(' · ');
    return `<div class="device-card">
      <div class="row between"><div class="name">${escapeHtml(s.deviceName || t('label.device'))}</div><div class="meta">${escapeHtml(t('sessions.windowsMeta', { windows: wins.length, tabs: tabCount, time: relativeTime(s.ts) }))}</div></div>
      <div class="meta" style="margin-top:4px">${preview}</div>
      <div class="prefrow-actions"><button class="btn small restore-current-btn" data-device="${escapeHtml(s.deviceId)}">${escapeHtml(t('action.restoreSession'))}</button></div>
    </div>`;
  }).join('');
  $('sessionsCurrentContainer').querySelectorAll('.restore-current-btn').forEach((b) => b.addEventListener('click', async () => {
    const s = S.sessionCurrentMap.get(b.getAttribute('data-device'));
    if (!s) return;
    b.disabled = true;
    try {
      const res = await send('session:restore', { payload: { windows: s.windows || [] } });
      flash(t('toast.windowsRestored', { count: res.restored }), 'ok');
    } catch (e) { flash(errText(e), 'err'); }
    b.disabled = false;
  }));
}

function renderVersionRows(container, snaps, emptyText) {
  if (!snaps.length) { container.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`; return; }
  container.innerHTML = `<table><thead><tr><th>${escapeHtml(t('table.label'))}</th><th>${escapeHtml(t('table.device'))}</th><th>${escapeHtml(t('table.time'))}</th><th>${escapeHtml(t('table.size'))}</th><th></th></tr></thead><tbody>${snaps.map((s) => `
    <tr>
      <td>${escapeHtml(s.label || t('label.untagged'))}</td>
      <td>${escapeHtml(s.deviceName || s.deviceId || '—')}</td>
      <td style="white-space:nowrap">${escapeHtml(formatTime(s.createdAt))}</td>
      <td>${escapeHtml(formatBytes(s.size))}</td>
      <td style="white-space:nowrap"><button class="btn small restore-ver-btn" data-id="${escapeHtml(s.id)}">${escapeHtml(t('action.restore'))}</button> <button class="btn small danger del-ver-btn" data-id="${escapeHtml(s.id)}">${escapeHtml(t('action.delete'))}</button></td>
    </tr>`).join('')}</tbody></table>`;
}

async function restoreVersionFlow(id) {
  if (!confirm(t('confirm.restoreVersion'))) return;
  flash(t('toast.restoring'));
  try {
    const res = await send('versions:restore', { id });
    flash(res.message || t('toast.versionRestored'), 'ok');
    await refreshAfterChange();
  } catch (e) { flash(errText(e), 'err'); }
}

async function deleteVersionFlow(id) {
  if (!confirm(t('confirm.deleteVersion'))) return;
  try { await send('versions:delete', { id }); await loadVersions(); flash(t('toast.versionDeleted'), 'ok'); }
  catch (e) { flash(errText(e), 'err'); }
}

async function loadSessionVersions() {
  try {
    const res = await send('versions:list', { collection: 'sessions' });
    S.sessionVersions = (res && res.snapshots) || [];
    renderVersionRows($('sessionVersionsContainer'), S.sessionVersions, t('versions.emptySessions'));
    $('sessionVersionsContainer').querySelectorAll('.restore-ver-btn').forEach((b) => b.addEventListener('click', () => restoreVersionFlow(b.getAttribute('data-id'))));
    $('sessionVersionsContainer').querySelectorAll('.del-ver-btn').forEach((b) => b.addEventListener('click', () => deleteVersionFlow(b.getAttribute('data-id'))));
  } catch (e) { $('sessionVersionsContainer').innerHTML = '<div class="empty">' + escapeHtml(errText(e)) + '</div>'; }
}

// ---------- native helper status ----------

function nativeErrText(e) {
  if (e && e.i18nKey) return errText(e);
  const code = e && e.code ? String(e.code) : '';
  const msg = (e && e.message) ? String(e.message) : '';
  if (code === 'no_storage' || code === 'empty'
    || /extension settings directory not found|settings directory not found|no (stored )?settings|no storage|storage is empty/i.test(msg)) {
    return t('extsettings.noStorage');
  }
  if (msg) return t('err.nativeFailed', { error: msg });
  return errText(e);
}

async function refreshNative(force = false) {
  if (S.native.checked && !force) return S.native;
  try {
    const info = await nativePing();
    S.native = { checked: true, available: true, info: info || {}, error: '' };
  } catch (e) {
    S.native = { checked: true, available: false, info: null, error: errText(e) };
  }
  return S.native;
}

function helperReadyText(info) {
  info = info || {};
  return {
    version: info.version || '?', os: info.os || '?', arch: info.arch || '?',
    profile: info.profile || '—',
  };
}

// ---------- extensions ----------

async function loadExtensionsSection() {
  await refreshNative(true);
  await refreshLocalExts();
}

async function refreshLocalExts() {
  if (!S.status || !S.status.connected) return;
  try { S.localExts = await send('local:extensions'); } catch { /* keep previous */ }
  renderExtensions();
}

function backupEligibleExts() {
  return (S.localExts || []).filter((e) => e && e.id && e.type === 'extension' && !e.isSelf);
}

async function backupExtensionSettings(ext, statusFn) {
  const name = ext.name || ext.id;
  if (typeof statusFn === 'function') statusFn(t('extsettings.backupProgress', { name }));
  const exp = await extExport(ext.id);
  const bytes = await extReadAll(`snapshots/${ext.id}.zip`, MAX_HELPER_ZIP_BYTES);
  if (!bytes || !bytes.length) throw LError('extsettings.noStorage');
  if (typeof statusFn === 'function') statusFn(t('extsettings.backupUploading', { name }));
  const dataB64 = bytesToB64(bytes);
  const res = await send('ext:settings:upload', {
    extId: ext.id,
    name: ext.name || (exp && exp.name) || ext.id,
    label: t('extsettings.helperBackupLabel'),
    dataB64,
    format: 'zip',
    helper: true,
  });
  return { res, size: bytes.length };
}

function renderExtensions() {
  const st = S.status;
  const remote = S.remote || {};
  const local = S.localExts || [];
  const localMap = new Map(local.map((e) => [e.id, e]));
  const helperReady = !!(S.native && S.native.available);
  // Missing on this device
  S.missingExts = new Map();
  for (const dev of Object.values(remote.extensions || {})) {
    if (!dev || dev.deviceId === st.deviceId) continue;
    for (const ext of dev.extensions || []) {
      if (!ext || !ext.id || ext.id === chrome.runtime.id) continue;
      if (localMap.has(ext.id)) continue;
      if (!S.missingExts.has(ext.id)) S.missingExts.set(ext.id, { ...ext, seenOn: dev.deviceName || t('label.device') });
    }
  }
  const missing = [...S.missingExts.values()];
  const bulkBtn = $('bulkInstallExtBtn');
  const bulkHint = $('bulkInstallHint');
  if (!missing.length) {
    $('missingExtensionsContainer').innerHTML = `<div class="empty">${escapeHtml(t('ext.noMissing'))}</div>`;
    if (bulkBtn) bulkBtn.classList.add('hidden');
    if (bulkHint) bulkHint.textContent = '';
  } else {
    if (bulkBtn) bulkBtn.classList.remove('hidden');
    if (bulkHint) bulkHint.textContent = missing.length > MAX_BULK_INSTALL ? t('ext.bulkCapHint', { max: MAX_BULK_INSTALL }) : '';
    $('missingExtensionsContainer').innerHTML = missing.map((e) => {
      const canStore = /^[a-p]{32}$/.test(String(e.id || ''));
      return `
      <div class="device-card">
        <div class="row between">
          <div><div class="name">${escapeHtml(e.name || e.id)}</div><div class="meta">${e.version ? escapeHtml(e.version) + ' · ' : ''}${escapeHtml(t('ext.installedOn', { device: e.seenOn }))} · <code>${escapeHtml(e.id)}</code></div></div>
          <div class="row wrap">
            <button class="btn small primary install-ext-btn" data-id="${escapeHtml(e.id)}">${escapeHtml(t('action.install'))}</button>
            ${canStore ? `<button class="link store-ext-btn" data-id="${escapeHtml(e.id)}">${escapeHtml(t('action.storePage'))}</button>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');
    $('missingExtensionsContainer').querySelectorAll('.install-ext-btn').forEach((b) => b.addEventListener('click', async () => {
      const ext = S.missingExts.get(b.getAttribute('data-id'));
      if (!ext) return;
      const url = crxInstallUrlFor(ext) || storeUrlFor(ext);
      if (!url) { flash(t('err.installUrlNotFound'), 'err'); return; }
      b.disabled = true;
      try { await chrome.tabs.create({ url, active: true }); flash(t('toast.installOpened', { name: ext.name || ext.id }), 'ok'); }
      catch (e) { flash(errText(e), 'err'); }
      b.disabled = false;
    }));
    $('missingExtensionsContainer').querySelectorAll('.store-ext-btn').forEach((b) => b.addEventListener('click', async () => {
      const ext = S.missingExts.get(b.getAttribute('data-id'));
      if (!ext) return;
      const url = storeUrlFor(ext);
      if (!url) { flash(t('err.installUrlNotFound'), 'err'); return; }
      b.disabled = true;
      try { await chrome.tabs.create({ url, active: true }); flash(t('toast.storeOpened', { name: ext.name || ext.id }), 'ok'); }
      catch (e) { flash(errText(e), 'err'); }
      b.disabled = false;
    }));
  }
  // Helper status + backup bar
  const helperHint = $('extHelperHint');
  if (helperHint) {
    if (helperReady) {
      helperHint.textContent = t('ext.helperReady', helperReadyText(S.native.info));
      helperHint.className = 'hint ok';
    } else {
      helperHint.textContent = t('ext.helperHint');
      helperHint.className = 'hint';
    }
  }
  const eligible = backupEligibleExts();
  const backupBar = $('extBackupBar');
  if (backupBar) backupBar.classList.toggle('hidden', !helperReady || !eligible.length);
  // Local list
  if (!local.length) {
    $('localExtensionsContainer').innerHTML = `<div class="empty">${escapeHtml(t('ext.noLocal'))}</div>`;
  } else {
    const showActions = helperReady && eligible.length > 0;
    $('localExtensionsContainer').innerHTML = `<table><thead><tr><th>${escapeHtml(t('table.enabled'))}</th><th>${escapeHtml(t('table.extension'))}</th><th>${escapeHtml(t('table.version'))}</th><th>ID</th>${showActions ? `<th>${escapeHtml(t('table.actions'))}</th>` : ''}</tr></thead><tbody>${local.map((e) => {
      const canBackup = showActions && e.type === 'extension' && !e.isSelf;
      return `
      <tr>
        <td><input type="checkbox" class="ext-toggle" data-id="${escapeHtml(e.id)}" ${e.enabled ? 'checked' : ''} ${(!e.mayDisable || e.isSelf) ? 'disabled' : ''}></td>
        <td><b>${escapeHtml(e.name)}</b>${e.isSelf ? '<span class="badge">' + escapeHtml(t('ext.thisBadge')) + '</span>' : ''}${e.installType === 'development' ? '<span class="chip warn">unpacked</span>' : ''}</td>
        <td>${escapeHtml(e.version || '')}</td>
        <td><code>${escapeHtml(e.id)}</code></td>
        ${showActions ? `<td>${canBackup ? `<button class="btn small ext-backup-btn" data-id="${escapeHtml(e.id)}">${escapeHtml(t('ext.backupBtn'))}</button>` : ''}</td>` : ''}
      </tr>`;
    }).join('')}</tbody></table>`;
    $('localExtensionsContainer').querySelectorAll('.ext-toggle').forEach((cb) => cb.addEventListener('change', async () => {
      cb.disabled = true;
      try {
        await send('extensions:setEnabled', { id: cb.getAttribute('data-id'), enabled: cb.checked });
        flash(t('toast.extensionStateUpdated'), 'ok');
        await refreshAfterChange();
      } catch (e) { flash(errText(e), 'err'); cb.checked = !cb.checked; }
      cb.disabled = false;
    }));
    $('localExtensionsContainer').querySelectorAll('.ext-backup-btn').forEach((b) => b.addEventListener('click', async () => {
      const ext = (S.localExts || []).find((x) => x.id === b.getAttribute('data-id'));
      if (!ext) return;
      const name = ext.name || ext.id;
      b.disabled = true;
      setMsg('extBackupMsg', t('extsettings.backupProgress', { name }));
      try {
        await backupExtensionSettings(ext, (txt) => setMsg('extBackupMsg', txt));
        S.remote = await send('remote:get');
        renderExtSettingsList();
        setMsg('extBackupMsg', t('toast.extBackupDone', { name }), 'ok');
        flash(t('toast.extBackupDone', { name }), 'ok');
      } catch (e) {
        const msg = nativeErrText(e);
        setMsg('extBackupMsg', msg, 'err');
        flash(msg, 'err');
        await refreshNative(true).catch(() => {});
        renderExtensions();
      }
      b.disabled = false;
    }));
  }
  // Remote lists
  const remoteDevs = Object.values(remote.extensions || {}).filter((d) => d.deviceId !== st.deviceId);
  if (!remoteDevs.length) {
    $('remoteExtensionsContainer').innerHTML = `<div class="empty">${escapeHtml(t('ext.noRemote'))}</div>`;
  } else {
    $('remoteExtensionsContainer').innerHTML = remoteDevs.map((d) => `
      <div class="device-card">
        <div class="row between"><div class="name">${escapeHtml(d.deviceName || t('label.device'))}</div><div class="meta">${escapeHtml(t('ext.countMeta', { count: (d.extensions || []).length, time: relativeTime(d.ts) }))}</div></div>
        <div style="margin-top:6px">${(d.extensions || []).map((e) => `<span class="chip ${e.enabled ? 'ok' : ''}">${escapeHtml(e.name || e.id)}${e.version ? ' ' + escapeHtml(e.version) : ''}${e.enabled ? '' : ' ' + escapeHtml(t('label.disabledSuffix'))}</span>`).join('')}</div>
      </div>`).join('');
  }
}

// ---------- extension settings ----------

async function loadExtSettingsSection() {
  try { S.localExts = await send('local:extensions'); } catch { /* keep previous */ }
  populateExtSettingsSelect();
  await refreshExtSettingsHelper();
  renderExtSettingsList();
}

function populateExtSettingsSelect() {
  const sel = $('extSettingsExt');
  if (!sel) return;
  const cur = sel.value;
  const list = S.localExts || [];
  sel.innerHTML = list.map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.name)}${e.isSelf ? ' (Heliumyncer)' : ''}</option>`).join('');
  if (cur && list.some((e) => e.id === cur)) sel.value = cur;
  const current = list.find((e) => e.id === sel.value);
  if (current && !$('extSettingsName').value) $('extSettingsName').value = current.name;
}

async function refreshExtSettingsHelper() {
  const statusEl = $('extHelperStatus');
  if (statusEl) {
    statusEl.textContent = t('extsettings.helperChecking');
    statusEl.className = 'hint';
  }
  await refreshNative(true);
  if (!statusEl) return;
  const pendingRow = $('extPendingRow');
  const pendingInfo = $('extPendingInfo');
  const clearBtn = $('clearPendingBtn');
  const restoreHint = $('extRestoreHint');
  if (!S.native.available) {
    statusEl.textContent = t('extsettings.helperUnavailable');
    statusEl.className = 'hint';
    if (pendingRow) pendingRow.classList.add('hidden');
    if (restoreHint) restoreHint.classList.remove('hidden');
    S.pending = { prefs: false, extensions: [] };
    return;
  }
  statusEl.textContent = t('extsettings.helperReady', helperReadyText(S.native.info));
  statusEl.className = 'hint ok';
  if (restoreHint) restoreHint.classList.add('hidden');
  if (pendingRow) pendingRow.classList.remove('hidden');
  try {
    S.pending = await pendingList();
  } catch {
    S.pending = { prefs: false, extensions: [] };
  }
  const ids = S.pending.extensions || [];
  const hasPending = !!S.pending.prefs || ids.length > 0;
  if (pendingInfo) {
    if (ids.length && S.pending.prefs) pendingInfo.textContent = t('extsettings.pendingBoth', { ids: ids.join(', ') });
    else if (ids.length) pendingInfo.textContent = t('extsettings.pendingExts', { ids: ids.join(', ') });
    else if (S.pending.prefs) pendingInfo.textContent = t('extsettings.pendingPrefs');
    else pendingInfo.textContent = t('extsettings.pendingNone');
  }
  if (clearBtn) clearBtn.classList.toggle('hidden', !hasPending);
}

function isZipBundle(b) {
  if (!b) return false;
  if (String(b.format || '').toLowerCase() === 'zip') return true;
  return isZipB64(b.dataB64 || '');
}

function renderExtSettingsList() {
  const bundles = Object.values((S.remote && S.remote.extensionSettings) || {});
  if (!bundles.length) {
    $('extSettingsList').innerHTML = `<div class="empty">${escapeHtml(t('extsettings.noBundles'))}</div>`;
    return;
  }
  const helperReady = !!(S.native && S.native.available);
  $('extSettingsList').innerHTML = `<table><thead><tr><th>${escapeHtml(t('table.extension'))}</th><th>${escapeHtml(t('table.label'))}</th><th>${escapeHtml(t('table.device'))}</th><th>${escapeHtml(t('table.time'))}</th><th>${escapeHtml(t('table.size'))}</th><th></th></tr></thead><tbody>${bundles.map((b) => {
    const size = Math.floor((b.dataB64 || '').length * 3 / 4);
    const zip = isZipBundle(b);
    return `<tr>
      <td><b>${escapeHtml(b.name || b.extId)}</b><br><code>${escapeHtml(b.extId)}</code>${zip ? ' <span class="chip">' + escapeHtml(t('extsettings.zipBadge')) + '</span>' : ''}</td>
      <td>${escapeHtml(b.label || '—')}</td>
      <td>${escapeHtml(b.deviceName || '—')}</td>
      <td style="white-space:nowrap">${escapeHtml(formatTime(b.ts))}</td>
      <td>${escapeHtml(formatBytes(size))}</td>
      <td style="white-space:nowrap">${zip ? `<button class="btn small restore-extset-btn" data-ext="${escapeHtml(b.extId)}" ${helperReady ? '' : 'disabled'} title="${escapeHtml(helperReady ? '' : t('extsettings.restoreNeedsHelper'))}">${escapeHtml(t('extsettings.restoreBtn'))}</button> ` : ''}<button class="btn small dl-extset-btn" data-ext="${escapeHtml(b.extId)}">${escapeHtml(t('action.download'))}</button></td>
    </tr>`;
  }).join('')}</tbody></table>`;
  $('extSettingsList').querySelectorAll('.dl-extset-btn').forEach((btn) => btn.addEventListener('click', () => {
    const b = (S.remote.extensionSettings || {})[btn.getAttribute('data-ext')];
    if (!b || !b.dataB64) return;
    const bytes = b64ToBytes(b.dataB64);
    const zip = isZipBundle(b);
    let ext = 'zip';
    let mime = 'application/zip';
    if (!zip) {
      let text = '';
      try { text = new TextDecoder().decode(bytes); } catch { text = ''; }
      ext = text.trim().startsWith('{') || text.trim().startsWith('[') ? 'json' : 'txt';
      mime = ext === 'json' ? 'application/json' : 'text/plain';
    }
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = `helium-syncer-${String(b.extId).slice(0, 12)}`;
    a.download = zip ? `${baseName}-${b.ts || Date.now()}.zip` : `${baseName}-${ext}.${b.ts || Date.now()}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }));
  $('extSettingsList').querySelectorAll('.restore-extset-btn').forEach((btn) => btn.addEventListener('click', async () => {
    const extId = btn.getAttribute('data-ext');
    const b = (S.remote.extensionSettings || {})[extId];
    if (!b || !b.dataB64) return;
    btn.disabled = true;
    setMsg('extSettingsMsg', t('extsettings.restoring'));
    try {
      let bytes;
      try { bytes = b64ToBytes(b.dataB64); } catch { throw LError('extsettings.notZipBundle'); }
      if (!isZipBytes(bytes)) throw LError('extsettings.notZipBundle');
      await extWriteAll(`staging/${extId}.zip`, bytes);
      await extStage(extId);
      const msg = t('extsettings.restoreStaged');
      setMsg('extSettingsMsg', msg, 'ok');
      flash(msg, 'ok');
      await refreshExtSettingsHelper();
      renderExtSettingsList();
    } catch (e) {
      const msg = nativeErrText(e);
      setMsg('extSettingsMsg', msg, 'err');
      flash(msg, 'err');
      await refreshNative(true).catch(() => {});
      await refreshExtSettingsHelper().catch(() => {});
      renderExtSettingsList();
    }
    btn.disabled = false;
  }));
}

// ---------- reading list ----------

async function loadReading() {
  const available = !!(chrome.readingList && chrome.readingList.query);
  const remote = (S.remote && S.remote.readingList) || null;
  let local = [];
  if (available) {
    try { local = await chrome.readingList.query({}); } catch { local = []; }
  }
  let statusText = t('reading.statusLocal', { count: local.length });
  if (remote) statusText += ' · ' + t('reading.statusRemote', { count: (remote.entries || []).length, device: remote.deviceName || t('label.device') });
  else statusText += ' · ' + t('reading.statusNoRemote');
  $('readingStatus').textContent = available ? statusText : t('reading.noApi');
  const renderList = (items, emptyText) => {
    if (!items.length) return `<div class="empty">${escapeHtml(emptyText)}</div>`;
    return items.slice(0, 60).map((e) => `<div style="padding:5px 0;border-bottom:1px solid var(--border)"><button class="url-btn" data-url="${escapeHtml(e.url)}">${escapeHtml(e.title || e.url)}</button> <span class="chip ${e.hasBeenRead ? '' : 'warn'}">${escapeHtml(e.hasBeenRead ? t('reading.read') : t('reading.unread'))}</span></div>`).join('');
  };
  $('readingLocal').innerHTML = renderList(local, available ? t('reading.emptyLocal') : t('reading.noApiShort'));
  $('readingRemote').innerHTML = renderList((remote && remote.entries) || [], t('reading.emptyRemote'));
  document.querySelectorAll('#section-reading .url-btn').forEach((b) => b.addEventListener('click', () => {
    const url = b.getAttribute('data-url');
    if (isHttpUrl(url)) chrome.tabs.create({ url, active: true });
  }));
}

// ---------- settings / privacy ----------

async function loadSettingsSection() {
  await refreshNative(true);
  renderProfileHelperState();
  await Promise.all([loadSettingsPreview(), loadProfilePrefsPanel()]);
}

function renderProfileHelperState() {
  const avail = !!(S.native && S.native.available);
  const unavailable = $('profilePrefsUnavailable');
  const form = $('profilePrefsForm');
  if (unavailable) unavailable.classList.toggle('hidden', avail);
  if (form) form.classList.toggle('hidden', !avail);
  if (avail && $('profileHelperInfo')) {
    const info = S.native.info || {};
    $('profileHelperInfo').textContent = t('settings.profileHelperReady', {
      version: info.version || '?', profile: info.profile || '—',
    });
  }
}

function fillProfilePrefsForm(p) {
  p = (p && typeof p === 'object') ? p : {};
  $('profileHomepage').value = typeof p.homepage === 'string' ? p.homepage : '';
  $('profileHomepageNewTab').checked = !!p.homepageIsNewTab;
  $('profileShowHomeButton').checked = p.showHomeButton === true;
  $('profileRestoreOnStartup').value = String([1, 4, 5].includes(Number(p.restoreOnStartup)) ? Number(p.restoreOnStartup) : 1);
  $('profileStartupUrls').value = Array.isArray(p.startupUrls) ? p.startupUrls.join('\n') : '';
  $('profileDownloadDir').value = typeof p.downloadDir === 'string' ? p.downloadDir : '';
  $('profilePromptForDownload').checked = !!p.promptForDownload;
}

function readProfilePrefsForm() {
  const restore = Number($('profileRestoreOnStartup').value);
  return {
    homepage: $('profileHomepage').value.trim(),
    homepageIsNewTab: $('profileHomepageNewTab').checked,
    showHomeButton: $('profileShowHomeButton').checked,
    restoreOnStartup: [1, 4, 5].includes(restore) ? restore : 1,
    startupUrls: $('profileStartupUrls').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    downloadDir: $('profileDownloadDir').value.trim(),
    promptForDownload: $('profilePromptForDownload').checked,
  };
}

async function loadProfilePrefsPanel() {
  renderProfileHelperState();
  if (!S.native || !S.native.available) return;
  setMsg('profilePrefsMsg', t('settings.profileLoading'));
  try {
    const prefs = await prefsGet();
    fillProfilePrefsForm(prefs);
    setMsg('profilePrefsMsg', '');
  } catch (e) {
    setMsg('profilePrefsMsg', nativeErrText(e), 'err');
    await refreshNative(true);
    renderProfileHelperState();
  }
}

async function loadSettingsPreview() {
  try {
    const privacy = await send('settings:preview');
    const entries = Object.entries(privacy || {});
    $('settingsLocalTable').innerHTML = entries.length
      ? `<table><thead><tr><th>${escapeHtml(t('table.setting'))}</th><th>${escapeHtml(t('table.value'))}</th><th>${escapeHtml(t('table.control'))}</th></tr></thead><tbody>${entries.map(([k, v]) => `<tr><td><code>${escapeHtml(k)}</code></td><td>${escapeHtml(String(v.value))}</td><td>${escapeHtml(String(v.levelOfControl))}</td></tr>`).join('')}</tbody></table>`
      : `<div class="empty">${escapeHtml(t('settings.noSettings'))}</div>`;
    const rs = S.remote && S.remote.settings;
    $('settingsRemoteInfo').textContent = rs
      ? t('settings.remoteInfo', { device: rs.deviceName || t('label.device'), time: relativeTime(rs.ts), keys: rs.privacyKeys || 0, applied: rs.applied || 0 })
      : t('settings.noRemoteData');
  } catch (e) {
    $('settingsLocalTable').innerHTML = '<div class="empty">' + escapeHtml(errText(e)) + '</div>';
  }
}

// ---------- versions ----------

async function loadVersions() {
  const sel = $('versionCollection');
  if (!sel) return;
  S.versionsCollection = sel.value || 'bookmarks';
  try {
    const res = await send('versions:list', { collection: S.versionsCollection });
    S.versions = (res && res.snapshots) || [];
    renderVersionRows($('versionsList'), S.versions, t('versions.emptyCollection'));
    $('versionsList').querySelectorAll('.restore-ver-btn').forEach((b) => b.addEventListener('click', () => restoreVersionFlow(b.getAttribute('data-id'))));
    $('versionsList').querySelectorAll('.del-ver-btn').forEach((b) => b.addEventListener('click', () => deleteVersionFlow(b.getAttribute('data-id'))));
  } catch (e) {
    $('versionsList').innerHTML = '<div class="empty">' + escapeHtml(errText(e)) + '</div>';
  }
}

// ---------- devices ----------

function renderDevices() {
  const st = S.status;
  const data = S.devicesData || { devices: [] };
  const devices = data.devices || [];
  const paired = st.pqPaired || {};
  if (!devices.length) {
    $('devicesContainer').innerHTML = `<div class="empty">${escapeHtml(t('devices.noList'))}</div>`;
  } else {
    $('devicesContainer').innerHTML = devices.map((d) => {
      const isCurrent = d.id === st.deviceId || d.current;
      const p = paired[d.id];
      return `<div class="device-card ${isCurrent ? 'current' : ''}">
        <div class="row between">
          <div>
            <div class="name">${escapeHtml(d.name || t('label.device'))}${isCurrent ? '<span class="badge">' + escapeHtml(t('label.thisDevice')) + '</span>' : ''}${p ? '<span class="badge gray">' + escapeHtml(t('devices.pqPairedBadge')) + '</span>' : ''}</div>
            <div class="meta">${escapeHtml(t('devices.meta', { platform: d.platform || '—', id: d.id, time: relativeTime(new Date(d.lastSeenAt).getTime()) }))}</div>
            <div class="meta">${escapeHtml(t('devices.pqFingerprintLabel', { fp: d.pqFingerprint || '—' }))}${p ? ' · ' + escapeHtml(t('devices.pairedAt', { time: relativeTime(p.at) })) : ''}</div>
          </div>
        </div>
        ${!isCurrent ? `<div class="prefrow-actions">
          <button class="btn small pq-pair-btn" data-id="${escapeHtml(d.id)}">${escapeHtml(t('action.pqPair'))}</button>
          <button class="btn small danger revoke-dev-btn" data-id="${escapeHtml(d.id)}">${escapeHtml(t('action.revokeDevice'))}</button>
        </div>` : ''}
      </div>`;
    }).join('');
    $('devicesContainer').querySelectorAll('.pq-pair-btn').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await send('pq:pair', { toDevice: b.getAttribute('data-id') }); flash(t('toast.pqEnvelopeSent'), 'ok'); await refreshAfterChange(); }
      catch (e) { flash(errText(e), 'err'); }
      b.disabled = false;
    }));
    $('devicesContainer').querySelectorAll('.revoke-dev-btn').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(t('confirm.revokeDevice'))) return;
      b.disabled = true;
      try { await send('devices:revoke', { deviceId: b.getAttribute('data-id') }); flash(t('toast.deviceRevoked'), 'ok'); await refreshAfterChange(); }
      catch (e) { flash(errText(e), 'err'); }
      b.disabled = false;
    }));
  }
  const own = devices.find((d) => d.id === st.deviceId);
  $('ownPqInfo').innerHTML = own
    ? t('devices.ownPq', {
      alg: escapeHtml(own.pqAlg || ''),
      fp: escapeHtml(own.pqFingerprint || ''),
      x25519: escapeHtml(own.x25519Pub || ''),
      mlkem: escapeHtml((own.mlkemPub || '').slice(0, 48)),
    })
    : escapeHtml(t('devices.noOwnPq'));
}

// ---------- about ----------

function renderAbout() {
  const st = S.status;
  $('aboutExtVer').textContent = st.version;
  $('aboutExtId').textContent = st.extensionId;
  $('aboutServerVer').textContent = st.serverInfo ? t('about.serverVersionValue', { version: st.serverInfo.version, protocol: st.serverInfo.protocol }) : '—';
  $('aboutProtocol').textContent = st.serverInfo ? String(st.serverInfo.protocol) : '—';
  $('aboutPQ').textContent = st.serverInfo && st.serverInfo.pq ? `${st.serverInfo.pq.kem} · ${st.serverInfo.pq.cipher} · ${st.serverInfo.pq.kdf}` : 'hybrid-x25519-mlkem768 · AES-256-GCM';
  $('aboutUpdateUrl').textContent = st.connected ? st.serverUrl + '/ext/update.xml' : '—';
}

// ---------- refresh orchestration ----------

function renderAllDynamic() {
  renderSidebar();
  renderConnect();
  if (S.status && S.status.connected) {
    renderOverview(); renderPrefs(); renderHistoryDeviceOptions(); renderTabsSection(); renderCurrentSessions(); renderExtensions(); populateExtSettingsSelect(); renderExtSettingsList(); renderDevices(); renderAbout();
  }
}

async function refreshAfterChange() {
  try {
    S.status = await send('status');
    S.remote = await send('remote:get');
    if (S.status.connected) {
      try { S.localExts = await send('local:extensions'); } catch { /* ignore */ }
      try { S.devicesData = await send('devices:list'); } catch { /* ignore */ }
    }
    renderAllDynamic();
    await onSectionShown(S.section);
  } catch (e) {
    flash(errText(e), 'err');
  }
}

async function refreshAll() {
  S.status = await send('status');
  S.remote = await send('remote:get');
  if (S.status.connected) {
    try { S.localExts = await send('local:extensions'); } catch { S.localExts = []; }
    try { S.devicesData = await send('devices:list'); } catch { S.devicesData = { devices: [] }; }
  } else {
    S.localExts = []; S.devicesData = { devices: [] };
  }
  renderAllDynamic();
  let initial = S.section;
  const hash = (location.hash || '').replace(/^#/, '');
  if (!initial || (!S.status.connected && initial === 'overview')) {
    initial = hash || (S.status.connected ? 'overview' : 'connect');
  }
  showSection(initial);
}

async function rerenderForLanguage() {
  applyStaticI18n(document);
  $('langSelect').value = getLang();
  flash('');
  setMsg('authMsg', '');
  setMsg('serverInfoBox', '');
  setMsg('extSettingsMsg', '');
  setMsg('extBackupMsg', '');
  setMsg('profilePrefsMsg', '');
  setMsg('versionMsg', '');
  $('historySummary').textContent = '';
  if (S.status) {
    renderAllDynamic();
    await onSectionShown(S.section);
  }
}

// ---------- static event wiring ----------

$('langSelect').addEventListener('change', async () => {
  await setLang($('langSelect').value);
  await rerenderForLanguage();
});

// Keep other open dashboard tabs in sync when the language changes.
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[LANG_KEY]) return;
    const lang = changes[LANG_KEY].newValue;
    if (!isSupportedLang(lang) || lang === getLang()) return;
    setCachedLang(lang);
    rerenderForLanguage().catch(() => {});
  });
} catch { /* ignore */ }

// Refresh the local/missing extension lists when extensions are installed or toggled.
for (const ev of ['onInstalled', 'onUninstalled', 'onEnabled', 'onDisabled']) {
  try {
    chrome.management[ev].addListener(() => {
      if (!S.status || !S.status.connected) return;
      refreshLocalExts().catch(() => {});
    });
  } catch { /* event missing */ }
}

$('nav').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.nav-item');
  if (!btn) return;
  showSection(btn.getAttribute('data-section'));
});

document.querySelectorAll('.auth-tab').forEach((b) => b.addEventListener('click', () => {
  S.authMode = b.getAttribute('data-auth');
  renderConnect();
  setMsg('authMsg', '');
}));

$('checkServerBtn').addEventListener('click', async () => {
  const btn = $('checkServerBtn');
  btn.disabled = true; setMsg('serverInfoBox', t('auth.checkingServer'));
  try {
    const res = await send('server:info', { serverUrl: $('serverUrl').value });
    S.serverPreview = res;
    const pq = res.info.pq || {};
    setMsg('serverInfoBox', t('auth.serverInfoOk', { service: res.info.service, version: res.info.version, registration: registrationLabel(res.info.registration), kem: pq.kem || '?' }), 'ok');
  } catch (e) { setMsg('serverInfoBox', errText(e), 'err'); }
  btn.disabled = false;
});

async function doAuth(kind) {
  const serverUrl = $('serverUrl').value;
  const btn = kind === 'login' ? $('loginBtn') : $('registerBtn');
  btn.disabled = true;
  setMsg('authMsg', t('auth.connecting'));
  try {
    let res;
    if (kind === 'login') {
      res = await send('auth:login', {
        serverUrl,
        username: $('loginUser').value,
        password: $('loginPass').value,
        deviceName: $('loginDevice').value,
      });
    } else {
      res = await send('auth:register', {
        serverUrl,
        username: $('regUser').value,
        password: $('regPass').value,
        invite: $('regInvite').value,
        deviceName: $('regDevice').value,
      });
    }
    setMsg('authMsg', t('auth.connected'), 'ok');
    S.section = 'overview';
    await refreshAll();
    showSection('overview');
    flash(t(kind === 'login' ? 'toast.loggedIn' : 'toast.registered'), 'ok');
  } catch (e) {
    setMsg('authMsg', errText(e), 'err');
  }
  btn.disabled = false;
}
$('loginBtn').addEventListener('click', () => doAuth('login'));
$('registerBtn').addEventListener('click', () => doAuth('register'));

$('logoutBtn').addEventListener('click', async () => {
  if (!confirm(t('confirm.logout'))) return;
  try { await send('auth:logout'); S.section = 'connect'; showSection('connect'); await refreshAll(); flash(t('toast.loggedOut'), 'ok'); }
  catch (e) { flash(errText(e), 'err'); }
});

$('changePasswordBtn').addEventListener('click', async () => {
  const np = $('newPassword').value;
  try { await send('auth:changePassword', { newPassword: np }); $('newPassword').value = ''; flash(t('toast.passwordChanged'), 'ok'); }
  catch (e) { flash(errText(e), 'err'); }
});

async function pauseToggle() {
  if (!S.status) return;
  try {
    await send('sync:pause', { paused: !S.status.paused });
    await refreshAfterChange();
    flash(t(S.status.paused ? 'toast.paused' : 'toast.resumed'), 'ok');
  } catch (e) { flash(errText(e), 'err'); }
}
$('accSyncBtn').addEventListener('click', async () => {
  try { await send('sync:now'); await refreshAfterChange(); flash(t('toast.synced'), 'ok'); }
  catch (e) { flash(errText(e), 'err'); }
});
$('accPauseBtn').addEventListener('click', pauseToggle);
$('ovSyncBtn').addEventListener('click', async () => {
  try { await send('sync:now'); await refreshAfterChange(); flash(t('toast.synced'), 'ok'); }
  catch (e) { flash(errText(e), 'err'); }
});
$('ovPauseBtn').addEventListener('click', pauseToggle);
$('ovRefreshBtn').addEventListener('click', () => refreshAfterChange());
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => showSection(b.getAttribute('data-goto'))));

$('prefLiveMode').addEventListener('change', async () => {
  try { await send('sync:prefs', { prefs: { liveTabsMode: $('prefLiveMode').value } }); await refreshAfterChange(); }
  catch (e) { flash(errText(e), 'err'); }
});

$('historySearchBtn').addEventListener('click', () => loadHistory().catch((e) => flash(errText(e), 'err')));
$('historyQuery').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') loadHistory().catch((e) => flash(errText(e), 'err')); });
$('historyDevice').addEventListener('change', () => loadHistory().catch(() => {}));
async function backfill(days) {
  setMsg('historySummary', t('history.scanning'));
  try {
    const res = await send('history:backfill', { days });
    flash(t('toast.historyBackfilled', { added: res.added, pending: res.pending }), 'ok');
    await refreshAfterChange();
    await loadHistory();
  } catch (e) { setMsg('historySummary', errText(e), 'err'); }
}
$('historyBackfill7').addEventListener('click', () => backfill(7));
$('historyBackfill90').addEventListener('click', () => backfill(90));

async function publishCollection(col, labelKey) {
  try {
    await send('sync:markDirty', { collection: col });
    const label = labelKey ? t(labelKey) : collectionLabel(col);
    flash(t('toast.collectionPublished', { collection: label }), 'ok');
    await refreshAfterChange();
  } catch (e) { flash(errText(e), 'err'); }
}
$('publishOpenTabsBtn').addEventListener('click', () => publishCollection('open_tabs'));
$('publishLiveTabsBtn').addEventListener('click', () => publishCollection('live_tabs'));
$('closeMirrorsBtn').addEventListener('click', async () => {
  try {
    const live = Object.keys((S.remote && S.remote.liveTabs) || {}).filter((id) => id !== S.status.deviceId);
    for (const id of live) await send('mirror:close', { deviceId: id });
    flash(t('toast.mirrorsClosed'), 'ok');
  } catch (e) { flash(errText(e), 'err'); }
});

$('saveSessionVersionBtn').addEventListener('click', async () => {
  const btn = $('saveSessionVersionBtn');
  btn.disabled = true;
  try {
    await send('versions:create', { collection: 'sessions', label: $('sessionLabel').value || t('label.session') });
    $('sessionLabel').value = '';
    flash(t('toast.sessionSaved'), 'ok');
    await loadSessionVersions();
  } catch (e) { flash(errText(e), 'err'); }
  btn.disabled = false;
});
$('refreshSessionVersions').addEventListener('click', () => loadSessionVersions());

$('refreshLocalExtBtn').addEventListener('click', () => refreshLocalExts());
$('bulkInstallExtBtn').addEventListener('click', async () => {
  const btn = $('bulkInstallExtBtn');
  const missing = [...S.missingExts.values()];
  if (!missing.length) return;
  btn.disabled = true;
  let opened = 0;
  try {
    for (const ext of missing.slice(0, MAX_BULK_INSTALL)) {
      const url = crxInstallUrlFor(ext) || storeUrlFor(ext);
      if (!url) continue;
      try { await chrome.tabs.create({ url, active: false }); opened++; } catch { /* skip broken tab */ }
    }
    flash(t('toast.bulkInstallOpened', { count: opened, total: missing.length }), 'ok');
  } catch (e) { flash(errText(e), 'err'); }
  btn.disabled = false;
});
$('extBackupAllBtn').addEventListener('click', async () => {
  const btn = $('extBackupAllBtn');
  const exts = backupEligibleExts();
  if (!exts.length) return;
  btn.disabled = true;
  let ok = 0;
  const errors = [];
  for (let i = 0; i < exts.length; i++) {
    const ext = exts[i];
    const name = ext.name || ext.id;
    setMsg('extBackupMsg', t('extsettings.backupAllProgress', { done: i + 1, total: exts.length, name }));
    try {
      await backupExtensionSettings(ext, null);
      ok++;
    } catch (e) {
      errors.push(`${name}: ${nativeErrText(e)}`);
    }
  }
  try { S.remote = await send('remote:get'); renderExtSettingsList(); } catch { /* ignore */ }
  const failed = errors.length;
  const summary = t('toast.extBackupAllDone', { ok, failed });
  if (failed) {
    setMsg('extBackupMsg', summary + ' ' + errors.join(' · '), 'err');
    flash(summary, 'err');
  } else {
    setMsg('extBackupMsg', summary, 'ok');
    flash(summary, 'ok');
  }
  await refreshNative(true).catch(() => {});
  renderExtensions();
  btn.disabled = false;
});
$('clearPendingBtn').addEventListener('click', async () => {
  const btn = $('clearPendingBtn');
  btn.disabled = true;
  try {
    await pendingClear();
    flash(t('extsettings.pendingCleared'), 'ok');
  } catch (e) {
    flash(nativeErrText(e), 'err');
  }
  await refreshExtSettingsHelper().catch(() => {});
  btn.disabled = false;
});
$('extSettingsExt').addEventListener('change', () => {
  const ext = (S.localExts || []).find((e) => e.id === $('extSettingsExt').value);
  if (ext) $('extSettingsName').value = ext.name;
});
$('extSettingsFile').addEventListener('change', async () => {
  const f = $('extSettingsFile').files && $('extSettingsFile').files[0];
  if (!f) return;
  try { $('extSettingsText').value = await f.text(); if (!$('extSettingsLabel').value) $('extSettingsLabel').value = f.name; }
  catch (e) { setMsg('extSettingsMsg', errText(e), 'err'); }
});
$('extSettingsUploadBtn').addEventListener('click', async () => {
  const extId = $('extSettingsExt').value;
  const name = $('extSettingsName').value || (S.localExts.find((e) => e.id === extId) || {}).name || extId;
  const label = $('extSettingsLabel').value;
  const dataText = $('extSettingsText').value;
  const btn = $('extSettingsUploadBtn');
  btn.disabled = true; setMsg('extSettingsMsg', t('extsettings.encrypting'));
  try {
    await send('ext:settings:upload', { extId, name, label, dataText });
    $('extSettingsText').value = ''; $('extSettingsFile').value = ''; $('extSettingsLabel').value = '';
    setMsg('extSettingsMsg', t('toast.bundleUploaded'), 'ok');
    S.remote = await send('remote:get');
    renderExtSettingsList();
  } catch (e) { setMsg('extSettingsMsg', errText(e), 'err'); }
  btn.disabled = false;
});

$('readingSyncNowBtn').addEventListener('click', () => publishCollection('reading_list', 'col.reading_list'));
$('readingRefreshBtn').addEventListener('click', () => { refreshAfterChange().then(() => loadReading()); });

$('settingsPushBtn').addEventListener('click', () => publishCollection('settings', 'col.privacySettings'));
$('settingsRefreshBtn').addEventListener('click', () => refreshAfterChange().then(() => loadSettingsPreview()));
$('profileReloadBtn').addEventListener('click', async () => {
  await refreshNative(true);
  await loadProfilePrefsPanel();
});
$('profileSaveBtn').addEventListener('click', async () => {
  const btn = $('profileSaveBtn');
  btn.disabled = true;
  setMsg('profilePrefsMsg', t('settings.profileSaving'));
  try {
    const prefs = readProfilePrefsForm();
    await prefsStage(prefs);
    await send('settings:saveProfilePrefs', { prefs });
    let syncErr = '';
    try { await send('sync:markDirty', { collection: 'settings' }); }
    catch (e) { syncErr = errText(e); }
    try { S.remote = await send('remote:get'); S.status = await send('status'); } catch { /* ignore */ }
    if (syncErr) {
      const msg = t('settings.profileSavedSyncError', { error: syncErr });
      setMsg('profilePrefsMsg', msg, 'err');
      flash(msg, 'err');
    } else {
      setMsg('profilePrefsMsg', t('settings.profileSaved'), 'ok');
      flash(t('settings.profileSaved'), 'ok');
    }
    await loadSettingsPreview().catch(() => {});
  } catch (e) {
    const msg = nativeErrText(e);
    setMsg('profilePrefsMsg', msg, 'err');
    flash(msg, 'err');
    await refreshNative(true);
    renderProfileHelperState();
  }
  btn.disabled = false;
});

$('versionCollection').addEventListener('change', () => loadVersions());
$('versionsRefreshBtn').addEventListener('click', () => loadVersions());
$('versionSaveBtn').addEventListener('click', async () => {
  const btn = $('versionSaveBtn');
  btn.disabled = true; setMsg('versionMsg', t('versions.creating'));
  try {
    await send('versions:create', { collection: $('versionCollection').value, label: $('versionLabel').value || t('label.manualVersion') });
    $('versionLabel').value = '';
    setMsg('versionMsg', t('toast.versionSaved'), 'ok');
    await loadVersions();
  } catch (e) { setMsg('versionMsg', errText(e), 'err'); }
  btn.disabled = false;
});

window.addEventListener('hashchange', () => {
  const h = (location.hash || '').replace(/^#/, '');
  if (h && h !== S.section) showSection(h);
});

(async () => {
  try {
    await initI18n();
    applyStaticI18n(document);
    $('langSelect').value = getLang();
  } catch { /* ignore */ }
  try {
    $('serverUrl').value = $('serverUrl').value || '';
  } catch { /* ignore */ }
  try {
    await refreshAll();
  } catch (e) {
    flash(errText(e), 'err');
  }
})();
