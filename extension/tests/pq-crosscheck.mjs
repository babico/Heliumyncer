// Cross-language PQ envelope check between Go (cmd/pqcheck) and extension JS.
// Run from repo root: node extension/tests/pq-crosscheck.mjs
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import * as C from '../lib/crypto.js';
import { ml_kem768, x25519 } from '../lib/pq.js';
import { bytesToB64, b64ToBytes } from '../lib/util.js';

const go = process.env.GO || 'go';
function run(args) {
  return execFileSync(go, ['run', './cmd/pqcheck', ...args], { encoding: 'utf8', cwd: process.cwd() }).trim();
}

// One shared key pair: x25519 private + ML-KEM-768 64-byte seed (d||z).
const xPriv = x25519.utils.randomSecretKey();
const xPub = x25519.getPublicKey(xPriv);
const seed = new Uint8Array(64);
crypto.getRandomValues(seed);
const kp = ml_kem768.keygen(seed);
const xPrivB64 = bytesToB64(xPriv);
const seedB64 = bytesToB64(seed);
const xPubB64 = bytesToB64(xPub);
const mlkemPubB64 = bytesToB64(kp.publicKey);

const goPub = JSON.parse(run(['pub', xPrivB64, seedB64]));
assert.equal(goPub.x25519Pub, xPubB64, 'X25519 public key mismatch Go vs JS');
assert.equal(goPub.mlkemPub, mlkemPubB64, 'ML-KEM-768 public key mismatch Go vs JS (seed derivation differs!)');
console.log('key derivation parity ok');

const adk = C.randomBytes(32);
const adkB64 = bytesToB64(adk);

// JS wraps -> Go unwraps
const envJs = await C.makeHybridEnvelope(adk, { x25519Pub: xPubB64, mlkemPub: mlkemPubB64 });
const openedByGo = run(['unwrap', xPrivB64, seedB64, JSON.stringify(envJs)]);
assert.equal(openedByGo, adkB64, 'Go failed to unwrap JS envelope');
console.log('JS -> Go envelope ok');

// Go wraps -> JS unwraps
const envGo = JSON.parse(run(['wrap', adkB64, xPubB64, mlkemPubB64]));
const openedByJs = await C.openHybridEnvelope(envGo, { x25519Priv: xPrivB64, mlkemPriv: bytesToB64(kp.secretKey) });
assert.equal(bytesToB64(openedByJs), adkB64, 'JS failed to unwrap Go envelope');
console.log('Go -> JS envelope ok');

console.log('\nCROSS-LANGUAGE PQ CHECKS PASSED');
