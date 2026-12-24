// Popup UI for Heliumyncer.
import { escapeHtml, formatTime, relativeTime, formatBytes, isHttpUrl } from './lib/util.js';
import { initI18n, applyStaticI18n, setCachedLang, t, statusErrorText, isSupportedLang, LANG_KEY } from './lib/i18n.js';

const $ = (id) => document.getElementById(id);

function errText(e) {
  if (e && e.i18nKey) {
    const val = t(e.i18nKey, e.i18nParams || null);
    if (val !== e.i18nKey) return val;
  }
  return (e && e.message) || String(e);
}

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error(t('err.noResponse'));
  if (!res.ok) {
    const err = res.error || {};
    const e = new Error(err.message || t('err.error'));
    e.code = err.code;
    e.status = err.status;
    if (err.i18nKey) { e.i18nKey = err.i18nKey; e.i18nParams = err.i18nParams || null; }
    throw e;
  }
  return res.data;
}

function showMsg(text, kind = '') {
  const el = $('msg');
  if (!text) { el.className = 'msg hidden'; el.textContent = ''; return; }
  el.className = 'msg ' + kind;
  el.textContent = text;
  setTimeout(() => {
    if (el.textContent === text) { el.className = 'msg hidden'; el.textContent = ''; }
  }, 2500);
}

let status = null;
let remote = null;
let devicesData = null;

function renderDisconnected() {
  $('disconnected').classList.remove('hidden');
  $('connected').classList.add('hidden');
  $('headerSub').textContent = t('status.notConnected');
  $('statusDot').className = 'dot';
}

async function refresh() {
  try {
    status = await send('status');
    const conn = status.connected;
    $('disconnected').classList.toggle('hidden', conn);
    $('connected').classList.toggle('hidden', !conn);
    if (!conn) { renderDisconnected(); return; }
    $('headerSub').textContent = `${status.username}@${status.serverUrl.replace(/^https?:\/\//, '')} · ${status.deviceName}`;
    $('statusDot').className = 'dot ' + (status.paused ? 'warn' : status.lastError ? 'err' : 'ok');
    const stateText = status.paused ? t('status.paused') : status.syncing ? t('status.syncing') : (status.lastError ? t('status.error') : t('status.ready'));
    $('syncState').textContent = stateText;
    $('lastSync').textContent = status.lastSyncAt ? relativeTime(status.lastSyncAt) : t('time.never');
    const errEl = $('lastError');
    if (status.lastError) { errEl.textContent = statusErrorText(status); errEl.classList.remove('hidden'); }
    else errEl.classList.add('hidden');
    $('pauseBtn').textContent = status.paused ? t('action.resume') : t('action.pause');
    $('liveToggle').checked = !!(status.prefs && status.prefs.liveTabs);
    $('liveMode').value = (status.prefs && status.prefs.liveTabsMode) || 'all';
    $('liveMode').disabled = !(status.prefs && status.prefs.liveTabs);
    await Promise.all([loadDevices(), loadRemote()]);
  } catch (e) {
    showMsg(errText(e), 'err');
  }
}

async function loadDevices() {
  const box = $('deviceList');
  try {
    devicesData = await send('devices:list');
    const list = (devicesData.devices || []).filter((d) => d.id !== status.deviceId);
    if (!list.length) {
      box.innerHTML = `<div class="hint">${escapeHtml(t('popup.noDevices'))}</div>`;
      return;
    }
    box.innerHTML = list.map((d) => `
      <div class="device-row">
        <div>
          <div class="device-name">${escapeHtml(d.name || t('label.device'))}</div>
          <div class="device-meta">${escapeHtml(d.platform || '')} · ${escapeHtml(t('popup.lastSeen', { time: relativeTime(new Date(d.lastSeenAt).getTime()) }))}</div>
        </div>
        <button class="btn ghost send-tab-btn" data-device="${escapeHtml(d.id)}">${escapeHtml(t('popup.sendTabBtn'))}</button>
      </div>`).join('');
    box.querySelectorAll('.send-tab-btn').forEach((btn) => btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-device');
      btn.disabled = true;
      try {
        await send('send:tab', { toDevice: id });
        showMsg(t('toast.tabSent'), 'ok');
      } catch (e) { showMsg(errText(e), 'err'); }
      btn.disabled = false;
    }));
  } catch (e) {
    box.innerHTML = '<div class="hint">' + escapeHtml(errText(e) || t('err.devicesLoad')) + '</div>';
  }
}

async function loadRemote() {
  const box = $('remoteTabs');
  try {
    remote = await send('remote:get');
    const open = remote.openTabs || {};
    const devices = Object.values(open).filter((d) => d.deviceId !== status.deviceId);
    if (!devices.length) {
      box.innerHTML = `<div class="hint">${escapeHtml(t('popup.noRemoteTabs'))}</div>`;
      return;
    }
    let html = '';
    for (const d of devices) {
      const tabs = (d.tabs || []).slice(0, 30);
      html += `<div><div class="remote-device-head">${escapeHtml(t('popup.tabsMeta', { device: d.deviceName || t('label.device'), count: tabs.length, time: relativeTime(d.ts) }))}</div>`;
      for (const tab of tabs) {
        const url = tab.url || '';
        const title = tab.title || url;
        html += `<button class="tab-item" data-url="${escapeHtml(url)}" title="${escapeHtml(url)}">${escapeHtml(title)}</button>`;
      }
      html += '</div>';
    }
    box.innerHTML = html;
    box.querySelectorAll('.tab-item').forEach((btn) => btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-url');
      if (isHttpUrl(url) || /^file:\/\//i.test(url)) chrome.tabs.create({ url, active: true });
    }));
  } catch (e) {
    box.innerHTML = '<div class="hint">' + escapeHtml(errText(e) || t('err.remoteTabsLoad')) + '</div>';
  }
}

async function onSyncNow() {
  const btn = $('syncNowBtn');
  btn.disabled = true; btn.textContent = t('status.syncing');
  try {
    await send('sync:now');
    showMsg(t('toast.syncComplete'), 'ok');
  } catch (e) { showMsg(errText(e), 'err'); }
  btn.disabled = false; btn.textContent = t('action.syncNow');
  await refresh();
}

function openOptions(hash = '') {
  const url = chrome.runtime.getURL('options.html' + hash);
  chrome.tabs.create({ url });
  window.close();
}

$('openOptionsBtn').addEventListener('click', () => openOptions(''));
$('optionsBtn').addEventListener('click', () => openOptions(''));
$('optionsBtn2').addEventListener('click', () => openOptions(''));
$('historyBtn').addEventListener('click', () => openOptions('#history'));
$('syncNowBtn').addEventListener('click', onSyncNow);
$('openTabsRefresh').addEventListener('click', loadRemote);
$('pauseBtn').addEventListener('click', async () => {
  try { await send('sync:pause', { paused: !(status && status.paused) }); await refresh(); }
  catch (e) { showMsg(errText(e), 'err'); }
});
$('liveToggle').addEventListener('change', async (ev) => {
  try {
    await send('sync:prefs', { prefs: { liveTabs: ev.target.checked } });
    await refresh();
  } catch (e) { showMsg(errText(e), 'err'); }
});
$('liveMode').addEventListener('change', async (ev) => {
  try { await send('sync:prefs', { prefs: { liveTabsMode: ev.target.value } }); await refresh(); }
  catch (e) { showMsg(errText(e), 'err'); }
});

// Re-render immediately when the language is changed in the dashboard.
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[LANG_KEY]) return;
    const lang = changes[LANG_KEY].newValue;
    if (!isSupportedLang(lang)) return;
    setCachedLang(lang);
    applyStaticI18n(document);
    refresh();
  });
} catch { /* ignore */ }

(async () => {
  await initI18n();
  applyStaticI18n(document);
  await refresh();
})();
