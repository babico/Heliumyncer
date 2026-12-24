// Extension list / state helpers (chrome.management) + install links.
import { LError } from './i18n.js';

export const CWS_DETAIL_PREFIX = 'https://chromewebstore.google.com/detail/';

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

export function installUrlFor(ext) {
  if (ext && ext.id && /^[a-p]{32}$/.test(ext.id)) {
    return CWS_DETAIL_PREFIX + ext.id;
  }
  if (ext && /^https?:\/\//i.test(ext.homepageUrl || '')) return ext.homepageUrl;
  if (ext && /^https?:\/\//i.test(ext.updateUrl || '')) return ext.updateUrl;
  return '';
}

export async function openInstallPage(ext) {
  const url = installUrlFor(ext);
  if (!url) throw LError('err.installUrlNotFound');
  await chrome.tabs.create({ url, active: true });
  return url;
}

export function extensionSignature(extensions) {
  return JSON.stringify((extensions || []).map((e) => [e.id, e.version, !!e.enabled]));
}
