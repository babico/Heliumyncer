// pqcheck is a small developer helper to verify cross-language compatibility
// of the hybrid X25519 + ML-KEM-768 envelope format (Go <-> extension JS).
package main

import (
	"crypto/ecdh"
	"crypto/mlkem"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"

	"heliumyncer/internal/server"
)

func dec(s string) []byte {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		fmt.Fprintln(os.Stderr, "base64:", err)
		os.Exit(1)
	}
	return b
}

func enc(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

func keypair(xPrivB64, seedB64 string) (*server.HybridKeyPair, error) {
	xk, err := ecdh.X25519().NewPrivateKey(dec(xPrivB64))
	if err != nil {
		return nil, err
	}
	dk, err := mlkem.NewDecapsulationKey768(dec(seedB64))
	if err != nil {
		return nil, err
	}
	return &server.HybridKeyPair{X25519Priv: xk, MLKEMDecap: dk}, nil
}

type envJSON struct {
	Alg             string `json:"alg"`
	EphPub          string `json:"ephPub"`
	MLKEMCiphertext string `json:"mlkemCiphertext"`
	Nonce           string `json:"nonce"`
	WrappedKey      string `json:"wrappedKey"`
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: pqcheck pub|unwrap|wrap ...")
		os.Exit(2)
	}
	switch os.Args[1] {
	case "pub":
		kp, err := keypair(os.Args[2], os.Args[3])
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		x, m := kp.PublicKeys()
		_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"x25519Pub": enc(x), "mlkemPub": enc(m)})
	case "unwrap":
		// unwrap <x25519Priv> <mlkemSeed> <envJSON>
		kp, err := keypair(os.Args[2], os.Args[3])
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		var e envJSON
		if err := json.Unmarshal([]byte(os.Args[4]), &e); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		adk, err := server.UnwrapHybrid(&server.HybridEnvelope{
			Alg: e.Alg, EphPub: dec(e.EphPub), MLKEMCiphertext: dec(e.MLKEMCiphertext),
			Nonce: dec(e.Nonce), WrappedKey: dec(e.WrappedKey),
		}, kp)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println(enc(adk))
	case "wrap":
		// wrap <adk> <x25519Pub> <mlkemPub>
		env, err := server.WrapHybrid(dec(os.Args[2]), dec(os.Args[3]), dec(os.Args[4]))
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		_ = json.NewEncoder(os.Stdout).Encode(envJSON{
			Alg: env.Alg, EphPub: enc(env.EphPub), MLKEMCiphertext: enc(env.MLKEMCiphertext),
			Nonce: enc(env.Nonce), WrappedKey: enc(env.WrappedKey),
		})
	default:
		fmt.Fprintln(os.Stderr, "unknown subcommand")
		os.Exit(2)
	}
}
