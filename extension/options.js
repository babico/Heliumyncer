// Heliumyncer options / dashboard UI.
import {
  escapeHtml, formatBytes, formatTime, relativeTime, isHttpUrl, b64ToBytes,
} from './lib/util.js';

const $ = (id) => document.getElementById(id);

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error('Arka plandan yanıt yok');
  if (!res.ok) {
    const err = res.error || {};
    const e = new Error(err.message || 'İşlem başarısız');
    e.code = err.code;
    e.status = err.status;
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
};

const PREF_DEFS = [
  { key: 'bookmarks', label: 'Bookmarks', desc: 'Yer imi ağacı; ilk senkronda eşleşenler birleştirilir, çakışmada ikisi de korunur.' },
  { key: 'history', label: 'Geçmiş', desc: 'Yeni ziyaretler + aranabilir geçmiş arşivi; diğer cihazların ziyaretleri gerçek zaman damgasıyla arşivde.' },
  { key: 'openTabs', label: 'Açık sekmeler (liste)', desc: 'Diğer cihazların açık sekmeleri periyodik anlık görüntüyle listelenir.' },
  { key: 'sendTab', label: 'Sekme gönderme', desc: 'Aktif sekmeyi diğer cihazda açma (inbox üzerinden).' },
  { key: 'liveTabs', label: 'Canlı sekme aynası', desc: 'Odaklı pencerenin sekmeleri diğer cihazlarda gerçek zamanlı ayrı bir pencerede aynalanır.' },
  { key: 'tabGroups', label: 'Tab grupları', desc: 'Sekme gruplarının başlık, renk ve durum bilgisi.' },
  { key: 'sessions', label: 'Oturumlar / snapshot', desc: 'Açık pencerelerin anlık görüntüsü; diğer cihazda geri yüklenebilir.' },
  { key: 'extensions', label: 'Eklenti listesi + durum', desc: 'Kurulu eklentiler ve açık/kapalı durumları.' },
  { key: 'extensionSettings', label: 'Eklenti ayarları', desc: 'Kendi ayarlarımız + diğer eklentiler için şifreli ayar paketleri.' },
  { key: 'readingList', label: 'Okuma listesi', desc: 'Chromium Okuma Listesi girişleri iki yönlü.' },
  { key: 'settings', label: 'Ayarlar', desc: 'chrome.privacy ile erişilebilen desteklenen tarayıcı ayarları + Heliumyncer tercihleri.' },
  { key: 'versions', label: 'Sürüm / geri yükleme', desc: 'Otomatik ve manuel şifreli anlık görüntüler; geri yükleme.' },
];

const PUBLISH_DEFS = [
  ['bookmarks', 'Bookmarks'], ['history', 'Geçmiş'], ['open_tabs', 'Açık sekmeler'],
  ['live_tabs', 'Canlı sekmeler'], ['tab_groups', 'Tab grupları'], ['sessions', 'Oturumlar'],
  ['extensions', 'Eklentiler'], ['reading_list', 'Okuma listesi'], ['settings', 'Ayarlar'],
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
  if (name === 'settings') await loadSettingsPreview();
  if (name === 'extsettings') { populateExtSettingsSelect(); renderExtSettingsList(); }
  if (name === 'extensions') await refreshLocalExts();
}

// ---------- render: sidebar / connect / overview ----------

function renderSidebar() {
  const st = S.status;
  $('sidebarSub').textContent = (st.serverInfo && st.serverInfo.version ? 'sunucu v' + st.serverInfo.version : 'v' + st.version);
  const pill = $('sidebarStatus');
  if (st.connected) {
    pill.textContent = `${st.username}@${st.serverUrl.replace(/^https?:\/\//, '')}`;
    pill.className = 'pill ' + (st.paused ? 'warn' : st.lastError ? 'err' : 'ok');
  } else {
    pill.textContent = 'bağlı değil';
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
    $('accPauseBtn').textContent = st.paused ? 'Devam Et' : 'Duraklat';
    $('overviewError').textContent = st.lastError || '';
    $('overviewError').classList.toggle('hidden', !st.lastError);
  } else {
    box.classList.add('hidden'); cbox.classList.remove('hidden');
    if (!$('serverUrl').value && st.serverUrl) $('serverUrl').value = st.serverUrl;
    if (!$('loginDevice').value) $('loginDevice').value = st.deviceName || 'Ev PC';
    if (!$('regDevice').value) $('regDevice').value = st.deviceName || 'Ev PC';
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
    { label: 'Durum', value: st.paused ? 'Duraklatıldı' : st.lastError ? 'Hata' : 'Bağlı', cls: st.paused ? '' : st.lastError ? '' : 'good' },
    { label: 'Son senkron', value: st.lastSyncAt ? relativeTime(st.lastSyncAt) : 'hiç', small: true },
    { label: 'Bu cihaz', value: st.deviceName, small: true },
    { label: 'Sunucu', value: st.serverUrl.replace(/^https?:\/\//, ''), small: true },
    { label: 'Yer imleri', value: `${st.local.bookmarks.urls} URL · ${st.local.bookmarks.folders} klasör`, small: true },
    { label: 'Geçmiş arşivi', value: `${st.local.historyArchive} kayıt${st.local.pendingHistory ? ` · ${st.local.pendingHistory} yüklenecek` : ''}`, small: true },
    { label: 'Bu cihazdaki eklenti', value: String(st.local.extensions), small: true },
    { label: 'Uzak cihaz sekmeleri', value: `${openDevices} cihaz · ${liveDevices} canlı`, small: true },
    { label: 'Uzak eklenti listeleri', value: `${Object.keys(remote.extensions || {}).length} cihaz`, small: true },
    { label: 'Sürümler', value: 'şifreli snapshot', small: true },
    { label: 'Şifreleme', value: 'E2EE · AES-256-GCM · PQ-ready (X25519+ML-KEM-768)', small: true },
  ];
  $('overviewStats').innerHTML = stats.map((s) => `<div class="stat ${s.cls || ''}"><div class="label">${escapeHtml(s.label)}</div><div class="value ${s.small ? 'small' : ''}">${escapeHtml(s.value)}</div></div>`).join('');
  $('ovPauseBtn').textContent = st.paused ? 'Devam Et' : 'Duraklat';
  $('overviewError').textContent = st.lastError || '';
  $('overviewError').classList.toggle('hidden', !st.lastError);
  const errs = [];
  if (st.errors && st.errors.decrypt) errs.push('Son şifre çözme hatası: #' + st.errors.decrypt.seq + ' (' + st.errors.decrypt.collection + ') — ' + st.errors.decrypt.message);
  if (st.errors && st.errors.envelope) errs.push('Son PQ zarf hatası: ' + st.errors.envelope.message);
  if (remote.readingList) errs.push('Okuma listesi son senkron: ' + remote.readingList.deviceName + ' · ' + relativeTime(remote.readingList.ts));
  $('overviewErrors').textContent = errs.join(' · ');
}

// ---------- prefs ----------

function renderPrefs() {
  const prefs = (S.status && S.status.prefs) || {};
  $('prefsList').innerHTML = PREF_DEFS.map((p) => `
    <label class="pref-row">
      <input type="checkbox" class="pref-check" data-pref="${p.key}" ${prefs[p.key] ? 'checked' : ''}>
      <span><span class="pref-title">${escapeHtml(p.label)}</span><br><span class="pref-desc">${escapeHtml(p.desc)}</span></span>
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
      flash('Tercih kaydedildi.', 'ok');
    } catch (e) { flash(e.message || String(e), 'err'); cb.checked = !cb.checked; }
    cb.disabled = false;
  }));
  $('publishButtons').innerHTML = PUBLISH_DEFS.map(([c, l]) => `<button class="btn small" data-publish="${c}">${escapeHtml(l)}</button>`).join('');
  $('publishButtons').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    const col = b.getAttribute('data-publish');
    b.disabled = true;
    try {
      await send('sync:markDirty', { collection: col });
      flash('Yayınlandı: ' + col, 'ok');
      await refreshAfterChange();
    } catch (e) { flash(e.message || String(e), 'err'); }
    b.disabled = false;
  }));
}

// ---------- history ----------

function renderHistoryDeviceOptions() {
  const sel = $('historyDevice');
  if (!sel) return;
  const cur = sel.value;
  const devices = (S.devicesData && S.devicesData.devices) || [];
  sel.innerHTML = '<option value="">Tüm cihazlar</option>' + devices.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}${d.current ? ' (bu cihaz)' : ''}</option>`).join('');
  sel.value = devices.some((d) => d.id === cur) ? cur : '';
}

async function loadHistory() {
  if (!S.status || !S.status.connected) return;
  const query = $('historyQuery').value;
  const device = $('historyDevice').value;
  const rows = await send('history:search', { query, opts: { device, limit: 300 } });
  $('historySummary').textContent = `${rows.length} sonuç · arşivde ${S.status.local.historyArchive} kayıt · ${S.status.local.pendingHistory} yüklenecek`;
  if (!rows.length) {
    $('historyResults').innerHTML = '<div class="empty">Sonuç yok. "Son 7 günü yükle" ile mevcut tarayıcı geçmişini arşive ekleyebilirsin.</div>';
    return;
  }
  const htmlRows = rows.map((r) => `
    <tr>
      <td>${escapeHtml(r.title || '—')}</td>
      <td><button class="url-btn" data-url="${escapeHtml(r.url)}">${escapeHtml(r.url)}</button></td>
      <td>${escapeHtml(r.deviceName || deviceNameById(r.deviceId) || '—')}</td>
      <td style="white-space:nowrap">${escapeHtml(formatTime(r.visitTime))}</td>
    </tr>`).join('');
  $('historyResults').innerHTML = `<table><thead><tr><th>Başlık</th><th>URL</th><th>Cihaz</th><th>Zaman</th></tr></thead><tbody>${htmlRows}</tbody></table>`;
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
    $('openTabsContainer').innerHTML = '<div class="empty">Diğer cihazlardan açık sekme anlık görüntüsü yok.</div>';
  } else {
    $('openTabsContainer').innerHTML = open.map((d) => {
      const tabs = d.tabs || [];
      const groups = d.groups || [];
      return `<div class="device-card">
        <div class="row between"><div class="name">${escapeHtml(d.deviceName || 'Device')}</div><div class="meta">${tabs.length} sekme · ${escapeHtml(relativeTime(d.ts))}</div></div>
        ${groups.length ? '<div style="margin:6px 0">' + groups.map((g) => `<span class="chip">${escapeHtml(g.title || 'grup')} · ${(g.tabs || []).length}</span>`).join('') + '</div>' : ''}
        <div style="margin-top:6px">${tabs.slice(0, 80).map((t) => `<div><button class="url-btn" data-url="${escapeHtml(t.url || '')}">${escapeHtml(t.title || t.url || '')}</button>${t.groupTitle ? ` <span class="chip">${escapeHtml(t.groupTitle)}</span>` : ''}${t.pinned ? ' <span class="chip">pin</span>' : ''}</div>`).join('')}</div>
      </div>`;
    }).join('');
  }
  const live = Object.values(remote.liveTabs || {}).filter((d) => d.deviceId !== st.deviceId);
  if (!live.length) {
    $('liveTabsContainer').innerHTML = '<div class="empty">Canlı sekme verisi yok. Karşı cihazda canlı ayna açık olmalı.</div>';
  } else {
    $('liveTabsContainer').innerHTML = live.map((d) => `<div class="device-card">
      <div class="row between"><div class="name">${escapeHtml(d.deviceName || 'Device')}</div><div class="meta">${d.mode === 'off' ? 'kapalı' : (d.mode === 'pinned_grouped' ? 'sabit+gruplu' : 'tüm sekmeler')} · ${(d.tabs || []).length} sekme · ${escapeHtml(relativeTime(d.ts))}</div></div>
      <div style="margin-top:6px">${(d.tabs || []).slice(0, 40).map((t) => `<div><button class="url-btn" data-url="${escapeHtml(t.url || '')}">${escapeHtml(t.title || t.url || '')}</button>${t.pinned ? ' <span class="chip">pin</span>' : ''}${t.groupTitle ? ` <span class="chip">${escapeHtml(t.groupTitle)}</span>` : ''}</div>`).join('')}</div>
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
    $('sessionsCurrentContainer').innerHTML = '<div class="empty">Diğer cihazlardan güncel oturum bilgisi yok.</div>';
    return;
  }
  $('sessionsCurrentContainer').innerHTML = sessions.map((s) => {
    const wins = s.windows || [];
    const tabCount = wins.reduce((a, w) => a + ((w.tabs || []).length), 0);
    const preview = wins.slice(0, 3).map((w) => (w.tabs || []).slice(0, 4).map((t) => escapeHtml(t.title || t.url || '')).join(', ')).join(' · ');
    return `<div class="device-card">
      <div class="row between"><div class="name">${escapeHtml(s.deviceName || 'Device')}</div><div class="meta">${wins.length} pencere · ${tabCount} sekme · ${escapeHtml(relativeTime(s.ts))}</div></div>
      <div class="meta" style="margin-top:4px">${preview}</div>
      <div class="prefrow-actions"><button class="btn small restore-current-btn" data-device="${escapeHtml(s.deviceId)}">Oturumu Geri Yükle</button></div>
    </div>`;
  }).join('');
  $('sessionsCurrentContainer').querySelectorAll('.restore-current-btn').forEach((b) => b.addEventListener('click', async () => {
    const s = S.sessionCurrentMap.get(b.getAttribute('data-device'));
    if (!s) return;
    b.disabled = true;
    try {
      const res = await send('session:restore', { payload: { windows: s.windows || [] } });
      flash(res.restored + ' pencere geri yüklendi.', 'ok');
    } catch (e) { flash(e.message || String(e), 'err'); }
    b.disabled = false;
  }));
}

function renderVersionRows(container, snaps, emptyText) {
  if (!snaps.length) { container.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`; return; }
  container.innerHTML = `<table><thead><tr><th>Etiket</th><th>Cihaz</th><th>Zaman</th><th>Boyut</th><th></th></tr></thead><tbody>${snaps.map((s) => `
    <tr>
      <td>${escapeHtml(s.label || '(etiketsiz)')}</td>
      <td>${escapeHtml(s.deviceName || s.deviceId || '—')}</td>
      <td style="white-space:nowrap">${escapeHtml(formatTime(s.createdAt))}</td>
      <td>${escapeHtml(formatBytes(s.size))}</td>
      <td style="white-space:nowrap"><button class="btn small restore-ver-btn" data-id="${escapeHtml(s.id)}">Geri Yükle</button> <button class="btn small danger del-ver-btn" data-id="${escapeHtml(s.id)}">Sil</button></td>
    </tr>`).join('')}</tbody></table>`;
}

async function restoreVersionFlow(id) {
  if (!confirm('Bu sürüm geri yüklenecek. Devam edilsin mi?')) return;
  flash('Geri yükleniyor…');
  try {
    const res = await send('versions:restore', { id });
    flash(res.message || 'Sürüm geri yüklendi.', 'ok');
    await refreshAfterChange();
  } catch (e) { flash(e.message || String(e), 'err'); }
}

async function deleteVersionFlow(id) {
  if (!confirm('Bu sürüm silinsin mi?')) return;
  try { await send('versions:delete', { id }); await loadVersions(); flash('Sürüm silindi.', 'ok'); }
  catch (e) { flash(e.message || String(e), 'err'); }
}

async function loadSessionVersions() {
  try {
    const res = await send('versions:list', { collection: 'sessions' });
    S.sessionVersions = (res && res.snapshots) || [];
    renderVersionRows($('sessionVersionsContainer'), S.sessionVersions, 'Kayıtlı oturum sürümü yok.');
    $('sessionVersionsContainer').querySelectorAll('.restore-ver-btn').forEach((b) => b.addEventListener('click', () => restoreVersionFlow(b.getAttribute('data-id'))));
    $('sessionVersionsContainer').querySelectorAll('.del-ver-btn').forEach((b) => b.addEventListener('click', () => deleteVersionFlow(b.getAttribute('data-id'))));
  } catch (e) { $('sessionVersionsContainer').innerHTML = '<div class="empty">' + escapeHtml(e.message || String(e)) + '</div>'; }
}

// ---------- extensions ----------

async function refreshLocalExts() {
  if (!S.status || !S.status.connected) return;
  try { S.localExts = await send('local:extensions'); } catch { /* keep previous */ }
  renderExtensions();
}

function renderExtensions() {
  const st = S.status;
  const remote = S.remote || {};
  const local = S.localExts || [];
  const localMap = new Map(local.map((e) => [e.id, e]));
  // Missing on this device
  S.missingExts = new Map();
  for (const dev of Object.values(remote.extensions || {})) {
    if (!dev || dev.deviceId === st.deviceId) continue;
    for (const ext of dev.extensions || []) {
      if (!ext || !ext.id || ext.id === chrome.runtime.id) continue;
      if (localMap.has(ext.id)) continue;
      if (!S.missingExts.has(ext.id)) S.missingExts.set(ext.id, { ...ext, seenOn: dev.deviceName || 'Device' });
    }
  }
  if (!S.missingExts.size) {
    $('missingExtensionsContainer').innerHTML = '<div class="empty">Bu cihazda eksik eklenti yok (veya henüz diğer cihaz listesi gelmedi).</div>';
  } else {
    $('missingExtensionsContainer').innerHTML = [...S.missingExts.values()].map((e) => `
      <div class="device-card">
        <div class="row between">
          <div><div class="name">${escapeHtml(e.name || e.id)}</div><div class="meta">${escapeHtml(e.version || '')} · ${escapeHtml(e.seenOn)} cihazında kurulu · <code>${escapeHtml(e.id)}</code></div></div>
          <button class="btn small install-ext-btn" data-id="${escapeHtml(e.id)}">Kur</button>
        </div>
      </div>`).join('');
    $('missingExtensionsContainer').querySelectorAll('.install-ext-btn').forEach((b) => b.addEventListener('click', async () => {
      const ext = S.missingExts.get(b.getAttribute('data-id'));
      b.disabled = true;
      try { await send('extensions:install', { ext }); flash('Mağaza sayfası açıldı: ' + (ext.name || ext.id), 'ok'); }
      catch (e) { flash(e.message || String(e), 'err'); }
      b.disabled = false;
    }));
  }
  // Local list
  if (!local.length) {
    $('localExtensionsContainer').innerHTML = '<div class="empty">Eklenti listesi alınamadı.</div>';
  } else {
    $('localExtensionsContainer').innerHTML = `<table><thead><tr><th>Açık</th><th>Eklenti</th><th>Sürüm</th><th>ID</th></tr></thead><tbody>${local.map((e) => `
      <tr>
        <td><input type="checkbox" class="ext-toggle" data-id="${escapeHtml(e.id)}" ${e.enabled ? 'checked' : ''} ${(!e.mayDisable || e.isSelf) ? 'disabled' : ''}></td>
        <td><b>${escapeHtml(e.name)}</b>${e.isSelf ? '<span class="badge">bu eklenti</span>' : ''}${e.installType === 'development' ? '<span class="chip warn">unpacked</span>' : ''}</td>
        <td>${escapeHtml(e.version || '')}</td>
        <td><code>${escapeHtml(e.id)}</code></td>
      </tr>`).join('')}</tbody></table>`;
    $('localExtensionsContainer').querySelectorAll('.ext-toggle').forEach((cb) => cb.addEventListener('change', async () => {
      cb.disabled = true;
      try {
        await send('extensions:setEnabled', { id: cb.getAttribute('data-id'), enabled: cb.checked });
        flash('Eklenti durumu güncellendi.', 'ok');
        await refreshAfterChange();
      } catch (e) { flash(e.message || String(e), 'err'); cb.checked = !cb.checked; }
      cb.disabled = false;
    }));
  }
  // Remote lists
  const remoteDevs = Object.values(remote.extensions || {}).filter((d) => d.deviceId !== st.deviceId);
  if (!remoteDevs.length) {
    $('remoteExtensionsContainer').innerHTML = '<div class="empty">Diğer cihazlardan eklenti listesi yok.</div>';
  } else {
    $('remoteExtensionsContainer').innerHTML = remoteDevs.map((d) => `
      <div class="device-card">
        <div class="row between"><div class="name">${escapeHtml(d.deviceName || 'Device')}</div><div class="meta">${(d.extensions || []).length} eklenti · ${escapeHtml(relativeTime(d.ts))}</div></div>
        <div style="margin-top:6px">${(d.extensions || []).map((e) => `<span class="chip ${e.enabled ? 'ok' : ''}">${escapeHtml(e.name || e.id)}${e.version ? ' ' + escapeHtml(e.version) : ''}${e.enabled ? '' : ' (kapalı)'}</span>`).join('')}</div>
      </div>`).join('');
  }
}

// ---------- extension settings ----------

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

function renderExtSettingsList() {
  const bundles = Object.values((S.remote && S.remote.extensionSettings) || {});
  if (!bundles.length) {
    $('extSettingsList').innerHTML = '<div class="empty">Henüz ayar paketi yok.</div>';
    return;
  }
  $('extSettingsList').innerHTML = `<table><thead><tr><th>Eklenti</th><th>Etiket</th><th>Cihaz</th><th>Zaman</th><th>Boyut</th><th></th></tr></thead><tbody>${bundles.map((b) => {
    const size = Math.floor((b.dataB64 || '').length * 3 / 4);
    return `<tr>
      <td><b>${escapeHtml(b.name || b.extId)}</b><br><code>${escapeHtml(b.extId)}</code></td>
      <td>${escapeHtml(b.label || '—')}</td>
      <td>${escapeHtml(b.deviceName || '—')}</td>
      <td style="white-space:nowrap">${escapeHtml(formatTime(b.ts))}</td>
      <td>${escapeHtml(formatBytes(size))}</td>
      <td><button class="btn small dl-extset-btn" data-ext="${escapeHtml(b.extId)}">İndir</button></td>
    </tr>`;
  }).join('')}</tbody></table>`;
  $('extSettingsList').querySelectorAll('.dl-extset-btn').forEach((btn) => btn.addEventListener('click', () => {
    const b = (S.remote.extensionSettings || {})[btn.getAttribute('data-ext')];
    if (!b || !b.dataB64) return;
    const bytes = b64ToBytes(b.dataB64);
    let text = '';
    try { text = new TextDecoder().decode(bytes); } catch { text = ''; }
    const ext = text.trim().startsWith('{') || text.trim().startsWith('[') ? 'json' : 'txt';
    const blob = new Blob([bytes], { type: ext === 'json' ? 'application/json' : 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `helium-syncer-${String(b.extId).slice(0, 12)}-${ext}.${b.ts || Date.now()}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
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
  $('readingStatus').textContent = available
    ? `${local.length} yerel kayıt${remote ? ` · ${(remote.entries || []).length} uzak kayıt (${remote.deviceName || 'Device'})` : ' · uzak kayıt yok'}`
    : 'chrome.readingList API bu tarayıcıda yok.';
  const renderList = (items, emptyText) => {
    if (!items.length) return `<div class="empty">${escapeHtml(emptyText)}</div>`;
    return items.slice(0, 60).map((e) => `<div style="padding:5px 0;border-bottom:1px solid var(--border)"><button class="url-btn" data-url="${escapeHtml(e.url)}">${escapeHtml(e.title || e.url)}</button> <span class="chip ${e.hasBeenRead ? '' : 'warn'}">${e.hasBeenRead ? 'okundu' : 'okunmadı'}</span></div>`).join('');
  };
  $('readingLocal').innerHTML = renderList(local, available ? 'Okuma listesi boş.' : 'API yok.');
  $('readingRemote').innerHTML = renderList((remote && remote.entries) || [], 'Uzak okuma listesi yok.');
  document.querySelectorAll('#section-reading .url-btn').forEach((b) => b.addEventListener('click', () => {
    const url = b.getAttribute('data-url');
    if (isHttpUrl(url)) chrome.tabs.create({ url, active: true });
  }));
}

// ---------- settings / privacy ----------

async function loadSettingsPreview() {
  try {
    const privacy = await send('settings:preview');
    const entries = Object.entries(privacy || {});
    $('settingsLocalTable').innerHTML = entries.length
      ? `<table><thead><tr><th>Ayar</th><th>Değer</th><th>Kontrol</th></tr></thead><tbody>${entries.map(([k, v]) => `<tr><td><code>${escapeHtml(k)}</code></td><td>${escapeHtml(String(v.value))}</td><td>${escapeHtml(String(v.levelOfControl))}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Desteklenen gizlilik ayarı okunamadı.</div>';
    const rs = S.remote && S.remote.settings;
    $('settingsRemoteInfo').textContent = rs
      ? `Uzak son senkron: ${rs.deviceName || 'Device'} · ${relativeTime(rs.ts)} · ${rs.privacyKeys || 0} gizlilik ayarı (${rs.applied || 0} uygulandı)`
      : 'Uzak ayar verisi yok.';
  } catch (e) {
    $('settingsLocalTable').innerHTML = '<div class="empty">' + escapeHtml(e.message || String(e)) + '</div>';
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
    renderVersionRows($('versionsList'), S.versions, 'Bu koleksiyon için sürüm yok.');
    $('versionsList').querySelectorAll('.restore-ver-btn').forEach((b) => b.addEventListener('click', () => restoreVersionFlow(b.getAttribute('data-id'))));
    $('versionsList').querySelectorAll('.del-ver-btn').forEach((b) => b.addEventListener('click', () => deleteVersionFlow(b.getAttribute('data-id'))));
  } catch (e) {
    $('versionsList').innerHTML = '<div class="empty">' + escapeHtml(e.message || String(e)) + '</div>';
  }
}

// ---------- devices ----------

function renderDevices() {
  const st = S.status;
  const data = S.devicesData || { devices: [] };
  const devices = data.devices || [];
  const paired = st.pqPaired || {};
  if (!devices.length) {
    $('devicesContainer').innerHTML = '<div class="empty">Cihaz listesi alınamadı.</div>';
  } else {
    $('devicesContainer').innerHTML = devices.map((d) => {
      const isCurrent = d.id === st.deviceId || d.current;
      const p = paired[d.id];
      return `<div class="device-card ${isCurrent ? 'current' : ''}">
        <div class="row between">
          <div>
            <div class="name">${escapeHtml(d.name || 'Device')}${isCurrent ? '<span class="badge">bu cihaz</span>' : ''}${p ? '<span class="badge gray">PQ eşleşti</span>' : ''}</div>
            <div class="meta">${escapeHtml(d.platform || '')} · ID <code>${escapeHtml(d.id)}</code> · son görülme ${escapeHtml(relativeTime(new Date(d.lastSeenAt).getTime()))}</div>
            <div class="meta">PQ parmak izi: <code>${escapeHtml(d.pqFingerprint || '—')}</code>${p ? ` · eşleşme ${escapeHtml(relativeTime(p.at))}` : ''}</div>
          </div>
        </div>
        ${!isCurrent ? `<div class="prefrow-actions">
          <button class="btn small pq-pair-btn" data-id="${escapeHtml(d.id)}">PQ Eşleştir</button>
          <button class="btn small danger revoke-dev-btn" data-id="${escapeHtml(d.id)}">Cihazı Kaldır</button>
        </div>` : ''}
      </div>`;
    }).join('');
    $('devicesContainer').querySelectorAll('.pq-pair-btn').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await send('pq:pair', { toDevice: b.getAttribute('data-id') }); flash('PQ zarfı gönderildi. Karşı cihaz bir sonraki senkronda doğrulayacak.', 'ok'); await refreshAfterChange(); }
      catch (e) { flash(e.message || String(e), 'err'); }
      b.disabled = false;
    }));
    $('devicesContainer').querySelectorAll('.revoke-dev-btn').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Bu cihazın oturumu kaldırılsın mı?')) return;
      b.disabled = true;
      try { await send('devices:revoke', { deviceId: b.getAttribute('data-id') }); flash('Cihaz kaldırıldı.', 'ok'); await refreshAfterChange(); }
      catch (e) { flash(e.message || String(e), 'err'); }
      b.disabled = false;
    }));
  }
  const own = devices.find((d) => d.id === st.deviceId);
  $('ownPqInfo').innerHTML = own
    ? `Alg: <code>${escapeHtml(own.pqAlg || '')}</code> · Parmak izi: <code>${escapeHtml(own.pqFingerprint || '')}</code><br>X25519 açık anahtar: <code>${escapeHtml(own.x25519Pub || '')}</code><br>ML-KEM-768 açık anahtar (1184 B): <code>${escapeHtml((own.mlkemPub || '').slice(0, 48))}…</code>`
    : 'Bu cihazın PQ bilgisi yok.';
}

// ---------- about ----------

function renderAbout() {
  const st = S.status;
  $('aboutExtVer').textContent = st.version;
  $('aboutExtId').textContent = st.extensionId;
  $('aboutServerVer').textContent = st.serverInfo ? (st.serverInfo.version + ' · protokol ' + st.serverInfo.protocol) : '—';
  $('aboutProtocol').textContent = st.serverInfo ? String(st.serverInfo.protocol) : '—';
  $('aboutPQ').textContent = st.serverInfo && st.serverInfo.pq ? `${st.serverInfo.pq.kem} · ${st.serverInfo.pq.cipher} · ${st.serverInfo.pq.kdf}` : 'hybrid-x25519-mlkem768 · AES-256-GCM';
  $('aboutUpdateUrl').textContent = st.connected ? st.serverUrl + '/ext/update.xml' : '—';
}

// ---------- refresh orchestration ----------

async function refreshAfterChange() {
  try {
    S.status = await send('status');
    S.remote = await send('remote:get');
    if (S.status.connected) {
      try { S.localExts = await send('local:extensions'); } catch { /* ignore */ }
      try { S.devicesData = await send('devices:list'); } catch { /* ignore */ }
    }
    renderSidebar();
    renderConnect();
    if (S.status.connected) {
      renderOverview(); renderPrefs(); renderHistoryDeviceOptions(); renderTabsSection(); renderCurrentSessions(); renderExtensions(); populateExtSettingsSelect(); renderExtSettingsList(); renderDevices(); renderAbout();
    }
    await onSectionShown(S.section);
  } catch (e) {
    flash(e.message || String(e), 'err');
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
  renderSidebar();
  renderConnect();
  if (S.status.connected) {
    renderOverview(); renderPrefs(); renderHistoryDeviceOptions(); renderTabsSection(); renderCurrentSessions(); renderExtensions(); populateExtSettingsSelect(); renderExtSettingsList(); renderDevices(); renderAbout();
  }
  let initial = S.section;
  const hash = (location.hash || '').replace(/^#/, '');
  if (!initial || (!S.status.connected && initial === 'overview')) {
    initial = hash || (S.status.connected ? 'overview' : 'connect');
  }
  showSection(initial);
}

// ---------- static event wiring ----------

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
  btn.disabled = true; setMsg('serverInfoBox', 'Kontrol ediliyor…');
  try {
    const res = await send('server:info', { serverUrl: $('serverUrl').value });
    S.serverPreview = res;
    const pq = res.info.pq || {};
    setMsg('serverInfoBox', `OK · ${res.info.service} v${res.info.version} · kayıt: ${res.info.registration} · PQ: ${pq.kem || '?'}`, 'ok');
  } catch (e) { setMsg('serverInfoBox', e.message || String(e), 'err'); }
  btn.disabled = false;
});

async function doAuth(kind) {
  const serverUrl = $('serverUrl').value;
  const btn = kind === 'login' ? $('loginBtn') : $('registerBtn');
  btn.disabled = true;
  setMsg('authMsg', 'Bağlanıyor…');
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
    setMsg('authMsg', 'Bağlandı.', 'ok');
    S.section = 'overview';
    await refreshAll();
    showSection('overview');
    flash(kind === 'login' ? 'Giriş yapıldı, ilk senkron başlatıldı.' : 'Hesap oluşturuldu, ilk senkron başlatıldı.', 'ok');
  } catch (e) {
    setMsg('authMsg', e.message || String(e), 'err');
  }
  btn.disabled = false;
}
$('loginBtn').addEventListener('click', () => doAuth('login'));
$('registerBtn').addEventListener('click', () => doAuth('register'));

$('logoutBtn').addEventListener('click', async () => {
  if (!confirm('Çıkış yapılsın mı? Yerel önbellek temizlenir; sunucudaki şifreli veriler kalır.')) return;
  try { await send('auth:logout'); S.section = 'connect'; showSection('connect'); await refreshAll(); flash('Çıkış yapıldı.', 'ok'); }
  catch (e) { flash(e.message || String(e), 'err'); }
});

$('changePasswordBtn').addEventListener('click', async () => {
  const np = $('newPassword').value;
  try { await send('auth:changePassword', { newPassword: np }); $('newPassword').value = ''; flash('Şifre değiştirildi. Diğer cihazlarda yeniden giriş gerekir.', 'ok'); }
  catch (e) { flash(e.message || String(e), 'err'); }
});

async function pauseToggle() {
  if (!S.status) return;
  try { await send('sync:pause', { paused: !S.status.paused }); await refreshAfterChange(); flash(S.status.paused ? 'Devam edildi.' : 'Duraklatıldı.', 'ok'); }
  catch (e) { flash(e.message || String(e), 'err'); }
}
$('accSyncBtn').addEventListener('click', async () => {
  try { await send('sync:now'); await refreshAfterChange(); flash('Senkronize edildi.', 'ok'); }
  catch (e) { flash(e.message || String(e), 'err'); }
});
$('accPauseBtn').addEventListener('click', pauseToggle);
$('ovSyncBtn').addEventListener('click', async () => {
  try { await send('sync:now'); await refreshAfterChange(); flash('Senkronize edildi.', 'ok'); }
  catch (e) { flash(e.message || String(e), 'err'); }
});
$('ovPauseBtn').addEventListener('click', pauseToggle);
$('ovRefreshBtn').addEventListener('click', () => refreshAfterChange());
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => showSection(b.getAttribute('data-goto'))));

$('prefLiveMode').addEventListener('change', async () => {
  try { await send('sync:prefs', { prefs: { liveTabsMode: $('prefLiveMode').value } }); await refreshAfterChange(); }
  catch (e) { flash(e.message || String(e), 'err'); }
});

$('historySearchBtn').addEventListener('click', () => loadHistory().catch((e) => flash(e.message || String(e), 'err')));
$('historyQuery').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') loadHistory().catch((e) => flash(e.message || String(e), 'err')); });
$('historyDevice').addEventListener('change', () => loadHistory().catch(() => {}));
async function backfill(days) {
  setMsg('historySummary', 'Geçmiş taranıyor…');
  try {
    const res = await send('history:backfill', { days });
    flash(`${res.added} yeni kayıt arşive eklendi; ${res.pending} kayıt yüklenmeyi bekliyor.`, 'ok');
    await refreshAfterChange();
    await loadHistory();
  } catch (e) { setMsg('historySummary', e.message || String(e), 'err'); }
}
$('historyBackfill7').addEventListener('click', () => backfill(7));
$('historyBackfill90').addEventListener('click', () => backfill(90));

async function publishCollection(col, label) {
  try { await send('sync:markDirty', { collection: col }); flash((label || col) + ' yayınlandı.', 'ok'); await refreshAfterChange(); }
  catch (e) { flash(e.message || String(e), 'err'); }
}
$('publishOpenTabsBtn').addEventListener('click', () => publishCollection('open_tabs'));
$('publishLiveTabsBtn').addEventListener('click', () => publishCollection('live_tabs'));
$('closeMirrorsBtn').addEventListener('click', async () => {
  try {
    const live = Object.keys((S.remote && S.remote.liveTabs) || {}).filter((id) => id !== S.status.deviceId);
    for (const id of live) await send('mirror:close', { deviceId: id });
    flash('Ayna pencereleri kapatıldı.', 'ok');
  } catch (e) { flash(e.message || String(e), 'err'); }
});

$('saveSessionVersionBtn').addEventListener('click', async () => {
  const btn = $('saveSessionVersionBtn');
  btn.disabled = true;
  try {
    await send('versions:create', { collection: 'sessions', label: $('sessionLabel').value || 'Oturum' });
    $('sessionLabel').value = '';
    flash('Oturum kaydedildi.', 'ok');
    await loadSessionVersions();
  } catch (e) { flash(e.message || String(e), 'err'); }
  btn.disabled = false;
});
$('refreshSessionVersions').addEventListener('click', () => loadSessionVersions());

$('refreshLocalExtBtn').addEventListener('click', () => refreshLocalExts());
$('extSettingsExt').addEventListener('change', () => {
  const ext = (S.localExts || []).find((e) => e.id === $('extSettingsExt').value);
  if (ext) $('extSettingsName').value = ext.name;
});
$('extSettingsFile').addEventListener('change', async () => {
  const f = $('extSettingsFile').files && $('extSettingsFile').files[0];
  if (!f) return;
  try { $('extSettingsText').value = await f.text(); if (!$('extSettingsLabel').value) $('extSettingsLabel').value = f.name; }
  catch (e) { setMsg('extSettingsMsg', e.message || String(e), 'err'); }
});
$('extSettingsUploadBtn').addEventListener('click', async () => {
  const extId = $('extSettingsExt').value;
  const name = $('extSettingsName').value || (S.localExts.find((e) => e.id === extId) || {}).name || extId;
  const label = $('extSettingsLabel').value;
  const dataText = $('extSettingsText').value;
  const btn = $('extSettingsUploadBtn');
  btn.disabled = true; setMsg('extSettingsMsg', 'Şifreleniyor ve yükleniyor…');
  try {
    await send('ext:settings:upload', { extId, name, label, dataText });
    $('extSettingsText').value = ''; $('extSettingsFile').value = ''; $('extSettingsLabel').value = '';
    setMsg('extSettingsMsg', 'Ayar paketi yüklendi.', 'ok');
    S.remote = await send('remote:get');
    renderExtSettingsList();
  } catch (e) { setMsg('extSettingsMsg', e.message || String(e), 'err'); }
  btn.disabled = false;
});

$('readingSyncNowBtn').addEventListener('click', () => publishCollection('reading_list', 'Okuma listesi'));
$('readingRefreshBtn').addEventListener('click', () => { refreshAfterChange().then(() => loadReading()); });

$('settingsPushBtn').addEventListener('click', () => publishCollection('settings', 'Gizlilik ayarları'));
$('settingsRefreshBtn').addEventListener('click', () => refreshAfterChange().then(() => loadSettingsPreview()));

$('versionCollection').addEventListener('change', () => loadVersions());
$('versionsRefreshBtn').addEventListener('click', () => loadVersions());
$('versionSaveBtn').addEventListener('click', async () => {
  const btn = $('versionSaveBtn');
  btn.disabled = true; setMsg('versionMsg', 'Sürüm oluşturuluyor…');
  try {
    await send('versions:create', { collection: $('versionCollection').value, label: $('versionLabel').value || 'Manuel sürüm' });
    $('versionLabel').value = '';
    setMsg('versionMsg', 'Sürüm kaydedildi.', 'ok');
    await loadVersions();
  } catch (e) { setMsg('versionMsg', e.message || String(e), 'err'); }
  btn.disabled = false;
});

window.addEventListener('hashchange', () => {
  const h = (location.hash || '').replace(/^#/, '');
  if (h && h !== S.section) showSection(h);
});

(async () => {
  try {
    $('serverUrl').value = $('serverUrl').value || '';
  } catch { /* ignore */ }
  try {
    await refreshAll();
  } catch (e) {
    flash(e.message || String(e), 'err');
  }
})();
