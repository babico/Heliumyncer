// Thin fetch wrapper around the Heliumyncer server API.
import { t, hasKey } from './i18n.js';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || code || ('HTTP ' + status));
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export class Api {
  constructor(baseUrl, token = '') {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.token = token || '';
  }

  async request(method, path, body, opts = {}) {
    if (!this.baseUrl) {
      const err = new ApiError(0, 'no_server', t('err.noServer'));
      err.i18nKey = 'err.noServer';
      throw err;
    }
    const headers = {};
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let resp;
    try {
      resp = await fetch(this.baseUrl + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: opts.signal,
        cache: 'no-store',
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      const reason = (e && e.message ? e.message : String(e));
      const err = new ApiError(0, 'network_error', t('err.network', { reason }));
      err.i18nKey = 'err.network';
      err.i18nParams = { reason };
      throw err;
    }
    const text = await resp.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    if (!resp.ok) {
      const err = data && data.error ? data.error : {};
      const code = err.code || 'http_' + resp.status;
      const key = 'server.' + code;
      if (hasKey(key)) {
        const localized = new ApiError(resp.status, code, t(key));
        localized.i18nKey = key;
        throw localized;
      }
      throw new ApiError(resp.status, code, err.message || t('err.serverStatus', { status: resp.status }));
    }
    return data;
  }

  get(path, opts) { return this.request('GET', path, undefined, opts); }
  post(path, body, opts) { return this.request('POST', path, body, opts); }
  del(path, opts) { return this.request('DELETE', path, undefined, opts); }

  async info() { return this.get('/api/v1/info'); }
  async salt(username) { return this.get('/api/v1/auth/salt?username=' + encodeURIComponent(username)); }
  async register(payload) { return this.post('/api/v1/auth/register', payload); }
  async login(payload) { return this.post('/api/v1/auth/login', payload); }
  async logout() { return this.post('/api/v1/auth/logout', {}); }
  async changePassword(payload) { return this.post('/api/v1/auth/change-password', payload); }
  async me() { return this.get('/api/v1/me'); }

  async getDevices() { return this.get('/api/v1/devices'); }
  async deleteDevice(id) { return this.del('/api/v1/devices/' + encodeURIComponent(id)); }
  async createEnvelope(payload) { return this.post('/api/v1/keys/envelopes', payload); }
  async listEnvelopes() { return this.get('/api/v1/keys/envelopes'); }
  async deleteEnvelope(id) { return this.del('/api/v1/keys/envelopes/' + encodeURIComponent(id)); }

  async append(entries) { return this.post('/api/v1/sync/append', { entries }); }
  async changes(since, opts = {}) {
    const q = new URLSearchParams();
    q.set('since', String(since || 0));
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.collections && opts.collections.length) q.set('collections', opts.collections.join(','));
    return this.get('/api/v1/sync/changes?' + q.toString(), opts);
  }
  async watch(since, timeoutSec = 20, signal) {
    const q = new URLSearchParams();
    q.set('since', String(since || 0));
    q.set('timeout', String(timeoutSec));
    return this.get('/api/v1/sync/watch?' + q.toString(), { signal });
  }
  async state() { return this.get('/api/v1/sync/state'); }

  async createSnapshot(collection, label, dataB64) {
    return this.post('/api/v1/snapshots', { collection, label, data: dataB64 });
  }
  async listSnapshots(collection) {
    const q = collection ? ('?collection=' + encodeURIComponent(collection)) : '';
    return this.get('/api/v1/snapshots' + q);
  }
  async getSnapshot(id) { return this.get('/api/v1/snapshots/' + encodeURIComponent(id)); }
  async deleteSnapshot(id) { return this.del('/api/v1/snapshots/' + encodeURIComponent(id)); }

  async sendInbox(to, kind, dataB64, ttlSec) {
    return this.post('/api/v1/inbox', { to, kind, data: dataB64, ttlSec: ttlSec || 0 });
  }
  async listInbox() { return this.get('/api/v1/inbox'); }
  async deleteInbox(id) { return this.del('/api/v1/inbox/' + encodeURIComponent(id)); }
}
