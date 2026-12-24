// Extension list / state helpers (chrome.management) + install links.
import { LError } from './i18n.js';

export const CWS_DETAIL_PREFIX = 'https://chromewebstore.google.com/detail/';
export const CWS_CRX_ENDPOINT = 'https://clients2.google.com/service/update2/crx';
export const MAX_BULK_INSTALL = 10;
export const MIN_PROD_VERSION = '116';

const EXT_ID_RE = /^[a-p]{32}$/;

export function isValidExtensionId(id) {
  return EXT_ID_RE.test(String(id || ''));
}

// Major Chrome/Helium version from the user agent, used as CRX prodversion.
export function browserMajorVersion(ua) {
  const s = typeof ua === 'string'
    ? ua
    : ((globalThis.navigator && globalThis.navigator.userAgent) || '');
  const m = s.match(/(?:Chrome|Chromium)\/(\d+)/);
  return m ? m[1] : MIN_PROD_VERSION;
}

// Direct Chrome Web Store CRX install URL (redirect to the CRX download).
export function crxInstallUrl(id, prodVersion) {
  if (!isValidExtensionId(id)) return '';
  const ver = String(prodVersion || browserMajorVersion());
  return `${CWS_CRX_ENDPOINT}?response=redirect&prodversion=${encodeURIComponent(ver)}&acceptformat=crx2,crx3&x=id%3D${id}%26uc`;
}

export async function listLocalExtensions() {
  let list = [];
  try {
    list = await chrome.management.getAll();
  } catch {
    return [];
  }
  return list
    .filter((e) => e && e.id)
    .map((e) => ({
      id: e.id,
      name: e.name || e.shortName || e.id,
      shortName: e.shortName || '',
      version: e.version || '',
      enabled: !!e.enabled,
      description: (e.description || '').slice(0, 400),
      installType: e.installType || '',
      mayDisable: !!e.mayDisable,
      homepageUrl: e.homepageUrl || '',
      updateUrl: e.updateUrl || '',
      optionsUrl: e.optionsUrl || '',
      isSelf: e.id === chrome.runtime.id,
      type: e.type || 'extension',
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr'));
}

export async function captureExtensionsPayload(deviceId, deviceName) {
  const extensions = await listLocalExtensions();
  return { deviceId, deviceName, ts: Date.now(), extensions };
}

export async function setExtensionEnabled(id, enabled) {
  await chrome.management.setEnabled(id, !!enabled);
}

// Chrome Web Store detail page (or homepage/update URL for non-store items).
export function storeUrlFor(ext) {
  const id = typeof ext === 'string' ? ext : (ext && ext.id);
  if (isValidExtensionId(id)) return CWS_DETAIL_PREFIX + id;
  if (ext && typeof ext === 'object') {
    if (/^https?:\/\//i.test(ext.homepageUrl || '')) return ext.homepageUrl;
    if (/^https?:\/\//i.test(ext.updateUrl || '')) return ext.updateUrl;
  }
  return '';
}

// Direct CRX URL for store extensions; homepage/update URL fallback otherwise.
export function crxInstallUrlFor(ext, prodVersion) {
  const id = typeof ext === 'string' ? ext : (ext && ext.id);
  if (isValidExtensionId(id)) return crxInstallUrl(id, prodVersion);
  return storeUrlFor(ext);
}

export function installUrlFor(ext) {
  return storeUrlFor(ext);
}

export async function openInstallPage(ext, mode = 'crx') {
  const url = mode === 'store'
    ? storeUrlFor(ext)
    : (crxInstallUrlFor(ext) || storeUrlFor(ext));
  if (!url) throw LError('err.installUrlNotFound');
  await chrome.tabs.create({ url, active: true });
  return url;
}

export async function openStorePage(ext) {
  return await openInstallPage(ext, 'store');
}

export async function openCrxInstall(ext) {
  return await openInstallPage(ext, 'crx');
}

// Opens one tab per missing extension (CRX URL, store fallback), capped.
export async function openBulkCrxInstall(exts, opts = {}) {
  const all = Array.isArray(exts) ? exts : [];
  const cap = Math.max(1, Math.min(Number(opts.cap) || MAX_BULK_INSTALL, MAX_BULK_INSTALL));
  let opened = 0;
  for (const ext of all.slice(0, cap)) {
    const url = crxInstallUrlFor(ext) || storeUrlFor(ext);
    if (!url) continue;
    await chrome.tabs.create({ url, active: !!opts.active });
    opened++;
  }
  return { opened, total: all.length, cap };
}

export function extensionSignature(extensions) {
  return JSON.stringify((extensions || []).map((e) => [e.id, e.version, !!e.enabled]));
}
