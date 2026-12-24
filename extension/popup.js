// Popup UI for Heliumyncer.
import { escapeHtml, formatTime, relativeTime, formatBytes, isHttpUrl } from './lib/util.js';

const $ = (id) => document.getElementById(id);

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error('Yanıt yok');
  if (!res.ok) throw new Error((res.error && res.error.message) || 'Hata');
  return res.data;
}

function showMsg(text, kind = '') {
  const el = $('msg');
  if (!text) { el.className = 'msg hidden'; el.textContent = ''; return; }
  el.className = 'msg ' + kind;
  el.textContent = text;
}

let status = null;
let remote = null;
let devicesData = null;

function renderDisconnected() {
  $('disconnected').classList.remove('hidden');
  $('connected').classList.add('hidden');
  $('headerSub').textContent = 'bağlı değil';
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
    let stateText = status.paused ? 'Duraklatıldı' : status.syncing ? 'Senkronize ediliyor…' : (status.lastError ? 'Hata' : 'Hazır · bağlı');
    $('syncState').textContent = stateText;
    $('lastSync').textContent = status.lastSyncAt ? relativeTime(status.lastSyncAt) : 'hiç';
    const errEl = $('lastError');
    if (status.lastError) { errEl.textContent = status.lastError; errEl.classList.remove('hidden'); }
    else errEl.classList.add('hidden');
    $('pauseBtn').textContent = status.paused ? 'Devam Et' : 'Duraklat';
    $('liveToggle').checked = !!(status.prefs && status.prefs.liveTabs);
    $('liveMode').value = (status.prefs && status.prefs.liveTabsMode) || 'all';
    $('liveMode').disabled = !(status.prefs && status.prefs.liveTabs);
    await Promise.all([loadDevices(), loadRemote()]);
  } catch (e) {
    showMsg(e.message || String(e), 'err');
  }
}

async function loadDevices() {
  const box = $('deviceList');
  try {
    devicesData = await send('devices:list');
    const list = (devicesData.devices || []).filter((d) => d.id !== status.deviceId);
    if (!list.length) {
      box.innerHTML = '<div class="hint">Başka cihaz yok. Diğer bilgisayarda aynı sunucuya giriş yap.</div>';
      return;
    }
    box.innerHTML = list.map((d) => `
      <div class="device-row">
        <div>
          <div class="device-name">${escapeHtml(d.name || 'Device')}</div>
          <div class="device-meta">${escapeHtml(d.platform || '')} · son görülme ${escapeHtml(relativeTime(new Date(d.lastSeenAt).getTime()))}</div>
        </div>
        <button class="btn ghost send-tab-btn" data-device="${escapeHtml(d.id)}">Sekme gönder</button>
      </div>`).join('');
    box.querySelectorAll('.send-tab-btn').forEach((btn) => btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-device');
      btn.disabled = true;
      try {
        await send('send:tab', { toDevice: id });
        showMsg('Sekme gönderildi.', 'ok');
        setTimeout(() => showMsg(''), 2500);
      } catch (e) { showMsg(e.message || String(e), 'err'); }
      btn.disabled = false;
    }));
  } catch (e) {
    box.innerHTML = '<div class="hint">' + escapeHtml(e.message || 'Cihazlar alınamadı') + '</div>';
  }
}

async function loadRemote() {
  const box = $('remoteTabs');
  try {
    remote = await send('remote:get');
    const open = remote.openTabs || {};
    const devices = Object.values(open).filter((d) => d.deviceId !== status.deviceId);
    if (!devices.length) {
      box.innerHTML = '<div class="hint">Diğer cihazlardan açık sekme bilgisi yok.</div>';
      return;
    }
    let html = '';
    for (const d of devices) {
      const tabs = (d.tabs || []).slice(0, 30);
      html += `<div><div class="remote-device-head">${escapeHtml(d.deviceName || 'Device')} · ${tabs.length} sekme · ${escapeHtml(relativeTime(d.ts))}</div>`;
      for (const t of tabs) {
        const url = t.url || '';
        const title = t.title || url;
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
    box.innerHTML = '<div class="hint">' + escapeHtml(e.message || 'Uzak sekmeler alınamadı') + '</div>';
  }
}

async function onSyncNow() {
  const btn = $('syncNowBtn');
  btn.disabled = true; btn.textContent = 'Senkronize ediliyor…';
  try {
    await send('sync:now');
    showMsg('Senkronizasyon tamamlandı.', 'ok');
    setTimeout(() => showMsg(''), 2500);
  } catch (e) { showMsg(e.message || String(e), 'err'); }
  btn.disabled = false; btn.textContent = 'Şimdi Senkronize Et';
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
  catch (e) { showMsg(e.message || String(e), 'err'); }
});
$('liveToggle').addEventListener('change', async (ev) => {
  try {
    await send('sync:prefs', { prefs: { liveTabs: ev.target.checked } });
    await refresh();
  } catch (e) { showMsg(e.message || String(e), 'err'); }
});
$('liveMode').addEventListener('change', async (ev) => {
  try { await send('sync:prefs', { prefs: { liveTabsMode: ev.target.value } }); await refresh(); }
  catch (e) { showMsg(e.message || String(e), 'err'); }
});

refresh();
