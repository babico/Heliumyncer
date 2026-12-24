// Small shared utilities for the Heliumyncer extension.
import { t, getLocale } from './i18n.js';

export const VERSION = '0.2.0';

export const COLLECTIONS = [
  'bookmarks', 'history', 'open_tabs', 'live_tabs', 'tab_groups',
  'sessions', 'extensions', 'extension_settings', 'reading_list', 'settings',
];

export const DEFAULT_PREFS = {
  bookmarks: true,
  history: true,
  openTabs: true,
  sendTab: true,
  liveTabs: false,
  liveTabsMode: 'all', // all | pinned_grouped
  tabGroups: true,
  sessions: true,
  extensions: true,
  extensionSettings: true,
  readingList: true,
  settings: true,
  versions: true,
};

export const ALARM_SYNC = 'hs-sync';
export const SYNC_MINUTES = 1;

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function uuid() {
  return crypto.randomUUID();
}

export function debounce(fn, ms) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      Promise.resolve(fn(...args)).catch(() => {});
    }, ms);
  };
  wrapped.cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  return wrapped;
}

export function clampString(s, max = 200) {
  s = String(s == null ? '' : s);
  return s.length > max ? s.slice(0, max) : s;
}

export function hostnameOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

export function isHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

export function formatBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

export function formatTime(ms) {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function relativeTime(ms) {
  if (!ms) return t('time.never');
  const d = Date.now() - ms;
  if (d < 45 * 1000) return t('time.justNow');
  if (d < 60 * 60 * 1000) return t('time.minutesAgo', { n: Math.max(1, Math.round(d / 60000)) });
  if (d < 24 * 60 * 60 * 1000) return t('time.hoursAgo', { n: Math.round(d / 3600000) });
  return t('time.daysAgo', { n: Math.round(d / 86400000) });
}

export function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function platformName() {
  const ua = (globalThis.navigator && navigator.userAgent) || '';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  if (/Linux/i.test(ua)) return 'linux';
  return 'other';
}

export function defaultDeviceName() {
  const p = platformName();
  const label = p === 'windows' ? 'Windows' : p === 'macos' ? 'Mac' : p === 'linux' ? 'Linux' : 'Device';
  return `Helium (${label})`;
}

export function bytesToB64(u8) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function b64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// True when bytes start with the local-file zip signature PK\x03\x04.
export function isZipBytes(u8) {
  return !!u8 && u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04;
}

export function isZipB64(s) {
  try {
    if (typeof s !== 'string' || s.length < 8) return false;
    return isZipBytes(b64ToBytes(s.slice(0, 8)));
  } catch {
    return false;
  }
}
