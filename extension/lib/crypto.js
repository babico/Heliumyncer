// Client-side cryptography for Heliumyncer.
// - Password -> PBKDF2-SHA256 master key (600k iterations, per-account salt)
// - HKDF-SHA256 subkeys: auth key, password-wrap key, per-collection AES-256-GCM keys
// - Account Data Key (ADK): random 32 bytes; data encrypted client-side only
// - Device pairing envelopes: hybrid X25519 + ML-KEM-768 (post-quantum ready)
import { ml_kem768, x25519 } from './pq.js';
import { bytesToB64, b64ToBytes } from './util.js';

export { bytesToB64 as toB64, b64ToBytes as fromB64 };

const enc = new TextEncoder();
const dec = new TextDecoder();
export const utf8 = (s) => enc.encode(s);
export const fromUtf8 = (u8) => dec.decode(u8);

const PBKDF2_ITERATIONS = 600000;
const PW_WRAP_AAD = 'helium-syncer-pw-wrap-v1';
const COL_SALT = 'helium-syncer-collection-v1';
const PQ_SALT = 'helium-syncer-pq-envelope-v1';
const PQ_INFO = 'helium-syncer hybrid x25519 + mlkem768 -> aes-256-gcm v1';
const PQ_AAD = 'helium-syncer pq envelope v1';
export const PQ_ALG = 'hybrid-x25519-mlkem768-aes256gcm';

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

function concatBytes(...parts) {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export async function pbkdf2(password, saltB64) {
  const material = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: b64ToBytes(saltB64), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material, 256,
  );
  return new Uint8Array(bits);
}

export async function hkdf(ikm, saltString, infoString, byteLen = 32) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8(saltString), info: utf8(infoString) },
    key, byteLen * 8,
  );
  return new Uint8Array(bits);
}

export async function sha256Hex(input) {
  const data = typeof input === 'string' ? utf8(input) : input;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function aesKey(raw) {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// Derives the login verifier and the password-wrap key from a password + salt.
export async function deriveKeys(password, saltB64) {
  const master = await pbkdf2(password, saltB64);
  const authKey = await hkdf(master, 'helium-syncer-auth-v1', 'auth key', 32);
  const pwKey = await hkdf(master, 'helium-syncer-wrap-v1', 'password wrap key', 32);
  return { master, authKeyB64: bytesToB64(authKey), pwKey };
}

export async function wrapADK(adkBytes, pwKey) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(PW_WRAP_AAD) },
    await aesKey(pwKey), adkBytes,
  );
  return { v: 1, alg: 'AES-256-GCM', n: bytesToB64(iv), c: bytesToB64(new Uint8Array(ct)) };
}

export async function unwrapADK(pwWrap, pwKey) {
  if (!pwWrap || !pwWrap.n || !pwWrap.c) throw new Error('Şifre paketi (pwWrap) geçersiz');
  const iv = b64ToBytes(pwWrap.n);
  const ct = b64ToBytes(pwWrap.c);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(PW_WRAP_AAD) },
    await aesKey(pwKey), ct,
  );
  return new Uint8Array(plain);
}

export async function generateADK() {
  return randomBytes(32);
}

async function collectionKey(adkBytes, collection) {
  return hkdf(adkBytes, COL_SALT, 'enc:' + collection, 32);
}

// Encrypts an object for a collection. Output: base64(12-byte nonce || ciphertext+tag).
export async function sealCollection(adkBytes, collection, obj) {
  const key = await collectionKey(adkBytes, collection);
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8('helium-syncer:' + collection + ':v1') },
    await aesKey(key), utf8(JSON.stringify(obj)),
  );
  return bytesToB64(concatBytes(iv, new Uint8Array(ct)));
}

export async function openCollection(adkBytes, collection, dataB64) {
  const raw = b64ToBytes(dataB64);
  if (raw.length < 12 + 16) throw new Error('şifreli kayıt çok kısa');
  const iv = raw.subarray(0, 12);
  const ct = raw.subarray(12);
  const key = await collectionKey(adkBytes, collection);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: utf8('helium-syncer:' + collection + ':v1') },
    await aesKey(key), ct,
  );
  return JSON.parse(dec.decode(plain));
}

// ---------- post-quantum ready device keys & envelopes ----------

export function generateDeviceKeys() {
  const xSk = x25519.utils.randomSecretKey();
  const xPk = x25519.getPublicKey(xSk);
  const kem = ml_kem768.keygen();
  return {
    x25519Priv: bytesToB64(xSk),
    x25519Pub: bytesToB64(xPk),
    mlkemPriv: bytesToB64(kem.secretKey),
    mlkemPub: bytesToB64(kem.publicKey),
  };
}

export function devicePublic(keys) {
  return { x25519Pub: keys.x25519Pub, mlkemPub: keys.mlkemPub };
}

// Must match server's deviceView fingerprint: sha256(x25519Pub + "|" + mlkemPub) first 16 hex.
export async function pqFingerprint(x25519PubB64, mlkemPubB64) {
  const hex = await sha256Hex(x25519PubB64 + '|' + mlkemPubB64);
  return hex.slice(0, 16);
}

export async function makeHybridEnvelope(adkBytes, targetPub) {
  const ephSk = x25519.utils.randomSecretKey();
  const ephPk = x25519.getPublicKey(ephSk);
  const targetX = b64ToBytes(targetPub.x25519Pub);
  const targetM = b64ToBytes(targetPub.mlkemPub);
  const ss1 = x25519.getSharedSecret(ephSk, targetX);
  const { cipherText, sharedSecret: ss2 } = ml_kem768.encapsulate(targetM);
  const key = await hkdf(concatBytes(ss1, ss2), PQ_SALT, PQ_INFO, 32);
  const nonce = randomBytes(12);
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: utf8(PQ_AAD) },
    await aesKey(key), adkBytes,
  );
  return {
    alg: PQ_ALG,
    ephPub: bytesToB64(ephPk),
    mlkemCiphertext: bytesToB64(cipherText),
    nonce: bytesToB64(nonce),
    wrappedKey: bytesToB64(new Uint8Array(wrapped)),
  };
}

export async function openHybridEnvelope(env, deviceKeys) {
  if (!env || env.alg !== PQ_ALG) throw new Error('desteklenmeyen PQ zarf algoritması');
  const ss1 = x25519.getSharedSecret(b64ToBytes(deviceKeys.x25519Priv), b64ToBytes(env.ephPub));
  const ss2 = ml_kem768.decapsulate(b64ToBytes(env.mlkemCiphertext), b64ToBytes(deviceKeys.mlkemPriv));
  const key = await hkdf(concatBytes(ss1, ss2), PQ_SALT, PQ_INFO, 32);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(env.nonce), additionalData: utf8(PQ_AAD) },
    await aesKey(key), b64ToBytes(env.wrappedKey),
  );
  return new Uint8Array(plain);
}

export function timingSafeEqualB64(a, b) {
  const x = b64ToBytes(a), y = b64ToBytes(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
