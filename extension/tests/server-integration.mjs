// Integration test: extension JS crypto/API against a real Go server.
// Usage: node extension/tests/server-integration.mjs http://127.0.0.1:8899
import assert from 'node:assert/strict';
import { Api } from '../lib/api.js';
import * as C from '../lib/crypto.js';
import { bytesToB64, b64ToBytes } from '../lib/util.js';

const url = process.argv[2] || 'http://127.0.0.1:8899';
const info = await fetch(url + '/api/v1/info').then((r) => r.json());
assert.equal(info.service, 'helium-syncer');
assert.equal(info.pq.kem, 'hybrid-x25519-mlkem768');
console.log('info ok', info.version, info.extensionId);

const uname = 'it_' + Date.now().toString(36);
const password = 'integration-test-password-123';
const saltB64 = bytesToB64(C.randomBytes(16));
const keys = await C.deriveKeys(password, saltB64);
const adk = await C.generateADK();
const pwWrap = await C.wrapADK(adk, keys.pwKey);
const dev1Keys = C.generateDeviceKeys();
const dev1Id = crypto.randomUUID();
const api0 = new Api(url);
const reg = await api0.register({
  username: uname, salt: saltB64, authKey: keys.authKeyB64, pwWrap,
  device: { id: dev1Id, name: 'JS IT Device 1', platform: 'linux', ...C.devicePublic(dev1Keys) },
});
assert.ok(reg.token);
const api1 = new Api(url, reg.token);
const me = await api1.me();
assert.equal(me.username, uname);
assert.equal(me.device.id, dev1Id);
console.log('register/me ok');

// Bookmark entry seal -> append -> changes -> open.
const payload = { deviceId: dev1Id, deviceName: 'JS IT Device 1', ts: Date.now(), tree: { v: 1, roots: [{ slot: 0, title: 'bar', children: [{ title: 'Example', url: 'https://example.com/' }] }] } };
const sealed = await C.sealCollection(adk, 'bookmarks', payload);
const app = await api1.append([{ collection: 'bookmarks', data: sealed, ts: payload.ts }]);
assert.equal(app.seqs.length, 1);
const changes = await api1.changes(0, { limit: 100 });
assert.ok(changes.entries.length >= 1);
const entry = changes.entries.find((e) => e.seq === app.seqs[0]);
const opened = await C.openCollection(adk, 'bookmarks', entry.data);
assert.deepEqual(opened, payload);
console.log('append/changes/open ok');

// Snapshot / version.
const snap = await api1.createSnapshot('bookmarks', 'JS IT version', sealed);
const list = await api1.listSnapshots('bookmarks');
assert.ok(list.snapshots.some((s) => s.id === snap.id));
const got = await api1.getSnapshot(snap.id);
const snapPayload = await C.openCollection(adk, got.collection, got.data);
assert.deepEqual(snapPayload, payload);
await api1.deleteSnapshot(snap.id);
console.log('snapshot ok');

// Second device login, unwrap pwWrap, PQ envelope, inbox.
const dev2Keys = C.generateDeviceKeys();
const dev2Id = crypto.randomUUID();
const login2 = await api0.login({
  username: uname, authKey: keys.authKeyB64,
  device: { id: dev2Id, name: 'JS IT Device 2', platform: 'windows', ...C.devicePublic(dev2Keys) },
});
const adkFromServer = await C.unwrapADK(login2.pwWrap, keys.pwKey);
assert.deepEqual([...adkFromServer], [...adk]);
const api2 = new Api(url, login2.token);
const devices = await api2.getDevices();
assert.equal(devices.devices.length, 2);
const target = devices.devices.find((d) => d.id === dev2Id);
assert.ok(target && target.mlkemPub);

// Send-tab inbox.
const sent = { kind: 'send_tab', v: 1, url: 'https://example.org/sent', title: 'Sent', sentAt: Date.now() };
const sentSealed = await C.sealCollection(adk, 'send_tab', sent);
const inbox = await api1.sendInbox(dev2Id, 'send_tab', sentSealed, 3600);
const listed = await api2.listInbox();
const item = listed.items.find((x) => x.id === inbox.id);
assert.ok(item);
const sentOpened = await C.openCollection(adk, 'send_tab', item.data);
assert.equal(sentOpened.url, sent.url);
await api2.deleteInbox(inbox.id);
console.log('inbox ok');

// Hybrid PQ envelope: device 1 wraps ADK for device 2's public keys; device 2 opens it.
const env = await C.makeHybridEnvelope(adk, { x25519Pub: target.x25519Pub, mlkemPub: target.mlkemPub });
await api1.createEnvelope({ to: dev2Id, ...env });
const envs = await api2.listEnvelopes();
assert.equal(envs.envelopes.length, 1);
const gotEnv = envs.envelopes[0];
const unwrapped = await C.openHybridEnvelope(gotEnv, dev2Keys);
assert.deepEqual([...unwrapped], [...adk]);
await api2.deleteEnvelope(gotEnv.id);
console.log('PQ envelope (JS -> Go -> JS) ok');

// Fingerprint parity check.
const fp = await C.pqFingerprint(dev2Keys.x25519Pub, dev2Keys.mlkemPub);
assert.equal(fp, target.pqFingerprint);
console.log('PQ fingerprint parity ok');

// Logout invalidates token.
await api1.logout();
let unauthorized = false;
try { await api1.me(); } catch (e) { unauthorized = e.status === 401; }
assert.equal(unauthorized, true);
console.log('logout ok');
console.log('\nALL INTEGRATION CHECKS PASSED');
