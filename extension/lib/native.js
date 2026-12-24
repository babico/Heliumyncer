// Native messaging client for the Heliumyncer helper (com.heliumyncer.helper).
// One-shot request/response messages; every helper call returns an object with
// ok:true on success or ok:false plus code/error on failure.
import { bytesToB64, b64ToBytes, formatBytes } from './util.js';
import { LError } from './i18n.js';

export const NATIVE_HOST = 'com.heliumyncer.helper';
export const NATIVE_TIMEOUT_MS = 15000;
export const MAX_CHUNK_BYTES = 524288;

function nativeUnavailable(detail) {
  const err = LError('err.nativeUnavailable');
  err.code = 'native_unavailable';
  if (detail) err.detail = String(detail);
  return err;
}

// Promise wrapper around chrome.runtime.sendNativeMessage.
export function sendNative(msg, timeoutMs = NATIVE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const rt = globalThis.chrome && chrome.runtime;
    if (!rt || typeof rt.sendNativeMessage !== 'function') {
      reject(nativeUnavailable('sendNativeMessage missing'));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = LError('err.nativeTimeout');
      err.code = 'native_timeout';
      reject(err);
    }, Math.max(100, Number(timeoutMs) || NATIVE_TIMEOUT_MS));

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    try {
      rt.sendNativeMessage(NATIVE_HOST, msg, (rawResp) => {
        // Read lastError synchronously inside the callback.
        const lastError = rt.lastError;
        if (lastError) {
          finish(reject, nativeUnavailable(lastError.message || 'lastError'));
          return;
        }
        let resp = rawResp;
        if (typeof resp === 'string') {
          try { resp = JSON.parse(resp); } catch { resp = null; }
        }
        if (!resp || typeof resp !== 'object') {
          finish(reject, nativeUnavailable('empty response'));
          return;
        }
        if (resp.ok === false) {
          const message = resp.error || resp.code || 'helper error';
          const err = new Error(String(message));
          err.code = resp.code || 'native_error';
          finish(reject, err);
          return;
        }
        finish(resolve, resp);
      });
    } catch (e) {
      finish(reject, nativeUnavailable(e && e.message ? e.message : String(e)));
    }
  });
}

export async function nativePing() {
  return await sendNative({ action: 'ping' });
}

export async function prefsGet() {
  const res = await sendNative({ action: 'prefs.get' });
  return (res && res.prefs && typeof res.prefs === 'object') ? res.prefs : {};
}

export async function prefsStage(prefs) {
  const body = (prefs && typeof prefs === 'object') ? prefs : {};
  return await sendNative({ action: 'prefs.stage', prefs: body });
}

export async function pendingList() {
  const res = await sendNative({ action: 'pending.list' });
  return {
    prefs: !!res.prefs,
    extensions: Array.isArray(res.extensions) ? res.extensions.map(String) : [],
  };
}

export async function pendingClear() {
  return await sendNative({ action: 'pending.clear' });
}

export async function extList() {
  const res = await sendNative({ action: 'extsettings.list' });
  return Array.isArray(res.extensions) ? res.extensions : [];
}

export async function extExport(id) {
  if (!id) throw LError('err.extIdRequired');
  return await sendNative({ action: 'extsettings.export', id: String(id) });
}

// Reads a helper-side file in chunks and returns the raw bytes as a Uint8Array.
export async function extReadAll(path, maxBytes = 0) {
  const chunks = [];
  let offset = 0;
  let total = 0;
  let size = null;
  let guard = 0;
  for (;;) {
    if (guard++ > 200000) break;
    const res = await sendNative({ action: 'file.read', path: String(path), offset, length: MAX_CHUNK_BYTES });
    if (typeof res.size === 'number') size = res.size;
    if (maxBytes && typeof size === 'number' && size > maxBytes) {
      throw LError('err.bundleTooLarge', { limit: formatBytes(maxBytes) });
    }
    const chunk = res.base64 ? b64ToBytes(String(res.base64)) : new Uint8Array(0);
    if (chunk.length) {
      chunks.push(chunk);
      total += chunk.length;
      offset += chunk.length;
    }
    if (maxBytes && total > maxBytes) {
      throw LError('err.bundleTooLarge', { limit: formatBytes(maxBytes) });
    }
    if (res.eof || chunk.length === 0) break;
    if (typeof size === 'number' && offset >= size) break;
  }
  if (typeof size === 'number' && size > total && !maxBytes) {
    // The helper may report size beyond what was read only on error; keep what we have.
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

// Writes bytes to a helper-side file in <= MAX_CHUNK_BYTES chunks.
// offset 0 makes the helper truncate the target file first.
export async function extWriteAll(path, bytes) {
  const data = (bytes instanceof Uint8Array) ? bytes : new Uint8Array(bytes || []);
  const target = String(path);
  if (!data.length) {
    return await sendNative({ action: 'file.write', path: target, offset: 0, base64: '' });
  }
  let offset = 0;
  let last = null;
  while (offset < data.length) {
    const end = Math.min(offset + MAX_CHUNK_BYTES, data.length);
    const chunk = data.subarray(offset, end);
    last = await sendNative({
      action: 'file.write',
      path: target,
      offset,
      base64: bytesToB64(chunk),
    });
    offset = end;
  }
  return last;
}

export async function extStage(id) {
  if (!id) throw LError('err.extIdRequired');
  return await sendNative({ action: 'extsettings.stage', id: String(id) });
}
