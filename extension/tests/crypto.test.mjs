// Run with: node extension/tests/crypto.test.mjs
import assert from 'node:assert/strict';
import * as C from '../lib/crypto.js';
import { bytesToB64, b64ToBytes } from '../lib/util.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok  ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
}

await test('password derivation is deterministic and domain-separated', async () => {
  const salt = bytesToB64(C.randomBytes(16));
  const a = await C.deriveKeys('correct horse battery staple', salt);
  const b = await C.deriveKeys('correct horse battery staple', salt);
  const c = await C.deriveKeys('wrong password', salt);
  assert.equal(a.authKeyB64, b.authKeyB64);
  assert.notEqual(a.authKeyB64, c.authKeyB64);
  assert.equal(b64ToBytes(a.authKeyB64).length, 32);
  assert.equal(a.pwKey.length, 32);
});

await test('ADK wrap/unwrap', async () => {
  const salt = bytesToB64(C.randomBytes(16));
  const keys = await C.deriveKeys('a-strong-password', salt);
  const adk = await C.generateADK();
  const wrap = await C.wrapADK(adk, keys.pwKey);
  const opened = await C.unwrapADK(wrap, keys.pwKey);
  assert.deepEqual([...opened], [...adk]);
  const other = await C.deriveKeys('another-password', salt);
  await assert.rejects(() => C.unwrapADK(wrap, other.pwKey));
});

await test('collection seal/open + tamper detection', async () => {
  const adk = await C.generateADK();
  const obj = { deviceId: 'd1', ts: 123, tree: { roots: [] }, hello: 'dünya' };
  const sealed = await C.sealCollection(adk, 'bookmarks', obj);
  const opened = await C.openCollection(adk, 'bookmarks', sealed);
  assert.deepEqual(opened, obj);
  await assert.rejects(() => C.openCollection(adk, 'history', sealed), 'wrong collection AAD must fail');
  const raw = b64ToBytes(sealed);
  raw[raw.length - 1] ^= 0xff;
  await assert.rejects(() => C.openCollection(adk, 'bookmarks', bytesToB64(raw)));
});

await test('hybrid X25519 + ML-KEM-768 envelope round-trip', async () => {
  const target = C.generateDeviceKeys();
  const adk = await C.generateADK();
  const env = await C.makeHybridEnvelope(adk, C.devicePublic(target));
  assert.equal(env.alg, C.PQ_ALG);
  assert.equal(b64ToBytes(env.ephPub).length, 32);
  assert.equal(b64ToBytes(env.mlkemCiphertext).length, 1088);
  assert.equal(b64ToBytes(env.nonce).length, 12);
  const opened = await C.openHybridEnvelope(env, target);
  assert.deepEqual([...opened], [...adk]);
  const other = C.generateDeviceKeys();
  await assert.rejects(() => C.openHybridEnvelope(env, other));
  const tampered = { ...env, wrappedKey: bytesToB64(C.randomBytes(b64ToBytes(env.wrappedKey).length)) };
  await assert.rejects(() => C.openHybridEnvelope(tampered, target));
});

await test('PQ fingerprint matches server format (sha256 hex first 16)', async () => {
  const keys = C.generateDeviceKeys();
  const fp = await C.pqFingerprint(keys.x25519Pub, keys.mlkemPub);
  assert.equal(fp.length, 16);
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(fp, await C.pqFingerprint(keys.x25519Pub, keys.mlkemPub));
});

console.log(`\n${passed} tests passed`);
