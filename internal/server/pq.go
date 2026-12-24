package server

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/mlkem"
	"crypto/rand"
	"crypto/sha256"
	"errors"
)

// Post-quantum readiness: every device has an X25519 key and an ML-KEM-768
// key. Key envelopes use a hybrid KEM (X25519 + ML-KEM-768) and AES-256-GCM.
// Symmetric data encryption (AES-256-GCM) is itself considered post-quantum
// safe against store-now-decrypt-later adversaries.

const (
	HybridKEMAlg = pqAlg
	pqInfo       = "helium-syncer hybrid x25519 + mlkem768 -> aes-256-gcm v1"
	pqSalt       = "helium-syncer-pq-envelope-v1"
	pqAAD        = "helium-syncer pq envelope v1"
)

// HybridKeyPair is a device's post-quantum-ready identity key pair.
type HybridKeyPair struct {
	X25519Priv *ecdh.PrivateKey
	MLKEMDecap *mlkem.DecapsulationKey768
}

// GenerateHybridKeyPair creates a fresh X25519 + ML-KEM-768 key pair.
func GenerateHybridKeyPair() (*HybridKeyPair, error) {
	x, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	m, err := mlkem.GenerateKey768()
	if err != nil {
		return nil, err
	}
	return &HybridKeyPair{X25519Priv: x, MLKEMDecap: m}, nil
}

// PublicKeys returns the raw X25519 (32 B) and ML-KEM-768 encapsulation key
// (1184 B) bytes.
func (k *HybridKeyPair) PublicKeys() (x25519Pub, mlkemPub []byte) {
	return k.X25519Priv.PublicKey().Bytes(), k.MLKEMDecap.EncapsulationKey().Bytes()
}

// HybridEnvelope is an AEAD-wrapped Account Data Key protected by a hybrid
// X25519 + ML-KEM-768 shared secret.
type HybridEnvelope struct {
	Alg             string
	EphPub          []byte
	MLKEMCiphertext []byte
	Nonce           []byte
	WrappedKey      []byte
}

func hybridKDF(ss1, ss2 []byte) ([]byte, error) {
	secret := make([]byte, 0, len(ss1)+len(ss2))
	secret = append(secret, ss1...)
	secret = append(secret, ss2...)
	return hkdf.Key(sha256.New, secret, []byte(pqSalt), pqInfo, 32)
}

// WrapHybrid encrypts adk for a recipient's hybrid public keys.
func WrapHybrid(adk, recipientX25519Pub, recipientMLKEMPub []byte) (*HybridEnvelope, error) {
	curve := ecdh.X25519()
	rx, err := curve.NewPublicKey(recipientX25519Pub)
	if err != nil {
		return nil, err
	}
	ek, err := mlkem.NewEncapsulationKey768(recipientMLKEMPub)
	if err != nil {
		return nil, err
	}
	eph, err := curve.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	ss1, err := eph.ECDH(rx)
	if err != nil {
		return nil, err
	}
	ss2, ct := ek.Encapsulate()
	key, err := hybridKDF(ss1, ss2)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	wrapped := gcm.Seal(nil, nonce, adk, []byte(pqAAD))
	return &HybridEnvelope{
		Alg:             pqAlg,
		EphPub:          eph.PublicKey().Bytes(),
		MLKEMCiphertext: ct,
		Nonce:           nonce,
		WrappedKey:      wrapped,
	}, nil
}

// UnwrapHybrid recovers the ADK using the recipient's private keys.
func UnwrapHybrid(env *HybridEnvelope, kp *HybridKeyPair) ([]byte, error) {
	if env == nil || kp == nil {
		return nil, errors.New("nil envelope or key pair")
	}
	if env.Alg != pqAlg {
		return nil, errors.New("unsupported envelope algorithm")
	}
	if len(env.EphPub) != 32 || len(env.MLKEMCiphertext) != 1088 || len(env.Nonce) != 12 {
		return nil, errors.New("malformed envelope")
	}
	eph, err := ecdh.X25519().NewPublicKey(env.EphPub)
	if err != nil {
		return nil, err
	}
	ss1, err := kp.X25519Priv.ECDH(eph)
	if err != nil {
		return nil, err
	}
	ss2, err := kp.MLKEMDecap.Decapsulate(env.MLKEMCiphertext)
	if err != nil {
		return nil, err
	}
	key, err := hybridKDF(ss1, ss2)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	adk, err := gcm.Open(nil, env.Nonce, env.WrappedKey, []byte(pqAAD))
	if err != nil {
		return nil, errors.New("envelope authentication failed")
	}
	return adk, nil
}
