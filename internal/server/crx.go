package server

import (
	"archive/zip"
	"bytes"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	_ "embed"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"html"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	assets "heliumyncer"
)

//go:embed web/install.html
var installPageHTML string

// loadOrCreateExtensionKey loads (or generates) the RSA key that signs the
// server-hosted extension CRX. The extension ID is derived from its public
// key, so it stays stable as long as the key file is kept with the data.
func loadOrCreateExtensionKey(dataDir string) (*rsa.PrivateKey, []byte, string, error) {
	keyPath := filepath.Join(dataDir, "extension-key.pem")
	var key *rsa.PrivateKey
	var pemBytes []byte
	if raw, err := os.ReadFile(keyPath); err == nil {
		block, _ := pem.Decode(raw)
		if block == nil {
			return nil, nil, "", errors.New("extension-key.pem is not valid PEM")
		}
		if k, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
			key = k
		} else if k8, err8 := x509.ParsePKCS8PrivateKey(block.Bytes); err8 == nil {
			if rk, ok := k8.(*rsa.PrivateKey); ok {
				key = rk
			}
		}
		if key == nil {
			return nil, nil, "", errors.New("extension-key.pem is not an RSA private key")
		}
		pemBytes = raw
	} else if os.IsNotExist(err) {
		k, err := rsa.GenerateKey(rand.Reader, 2048)
		if err != nil {
			return nil, nil, "", err
		}
		key = k
		pemBytes = pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)})
		if err := os.WriteFile(keyPath, pemBytes, 0o600); err != nil {
			return nil, nil, "", fmt.Errorf("write extension key: %w", err)
		}
	} else {
		return nil, nil, "", fmt.Errorf("read extension key: %w", err)
	}
	extID, err := extensionIDFromPublicKey(&key.PublicKey)
	if err != nil {
		return nil, nil, "", err
	}
	return key, pemBytes, extID, nil
}

// extensionIDFromPublicKey computes the Chromium extension ID: the first 16
// bytes of SHA-256(SubjectPublicKeyInfo DER), each nibble mapped 0-9a-f to a-p.
func extensionIDFromPublicKey(pub *rsa.PublicKey) (string, error) {
	der, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(der)
	var b strings.Builder
	for _, by := range sum[:16] {
		for _, nib := range []byte{by >> 4, by & 0x0f} {
			b.WriteByte(byte('a' + nib))
		}
	}
	return b.String(), nil
}

func crxIDBytes(extID string) ([]byte, error) {
	if len(extID) != 32 {
		return nil, errors.New("invalid extension id length")
	}
	out := make([]byte, 16)
	for i := 0; i < 16; i++ {
		hi := extID[2*i] - 'a'
		lo := extID[2*i+1] - 'a'
		if hi > 15 || lo > 15 {
			return nil, errors.New("invalid extension id character")
		}
		out[i] = hi<<4 | lo
	}
	return out, nil
}

func appendVarint(dst []byte, v uint64) []byte {
	for v >= 0x80 {
		dst = append(dst, byte(v)|0x80)
		v >>= 7
	}
	return append(dst, byte(v))
}

// protoBytesField encodes a length-delimited protobuf field.
func protoBytesField(fieldNum uint64, data []byte) []byte {
	out := make([]byte, 0, len(data)+12)
	out = appendVarint(out, (fieldNum<<3)|2)
	out = appendVarint(out, uint64(len(data)))
	return append(out, data...)
}

// buildExtensionZip creates the extension zip. When injectUpdateURL is true,
// manifest.update_url is rewritten to this server's update manifest so
// installations from this server auto-update from it.
func (s *Server) buildExtensionZip(injectUpdateURL bool) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	err := fs.WalkDir(assets.ExtensionFiles, "extension", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel := strings.TrimPrefix(p, "extension/")
		if rel == "" || rel == "extension" {
			return nil
		}
		if d.IsDir() {
			switch rel {
			case "tests", "node_modules", ".git":
				return fs.SkipDir
			}
			return nil
		}
		base := path.Base(rel)
		if base == ".DS_Store" || strings.HasSuffix(base, ".map") {
			return nil
		}
		data, err := assets.ExtensionFiles.ReadFile(p)
		if err != nil {
			return err
		}
		if rel == "manifest.json" && injectUpdateURL {
			var m map[string]any
			if err := json.Unmarshal(data, &m); err != nil {
				return fmt.Errorf("embedded manifest.json: %w", err)
			}
			m["update_url"] = s.publicURL + "/ext/update.xml"
			data, err = json.MarshalIndent(m, "", "  ")
			if err != nil {
				return err
			}
		}
		hdr := &zip.FileHeader{Name: rel, Method: zip.Deflate}
		hdr.SetMode(0o644)
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		if _, err := w.Write(data); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		_ = zw.Close()
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// buildCRXFromZip wraps a zip in a signed CRX3 file.
func (s *Server) buildCRXFromZip(zipBytes []byte) ([]byte, error) {
	idBytes, err := crxIDBytes(s.extID)
	if err != nil {
		return nil, err
	}
	// SignedData { bytes crx_id = 1; }
	signedData := protoBytesField(1, idBytes)
	digest := sha256.Sum256(signedData)
	sig, err := rsa.SignPKCS1v15(rand.Reader, s.extKey, crypto.SHA256, digest[:])
	if err != nil {
		return nil, err
	}
	pubDER, err := x509.MarshalPKIXPublicKey(&s.extKey.PublicKey)
	if err != nil {
		return nil, err
	}
	// AsymmetricKeyProof { bytes public_key = 1; bytes signature = 2; }
	proof := append(protoBytesField(1, pubDER), protoBytesField(2, sig)...)
	// CrxFileHeader { repeated AsymmetricKeyProof sha256_with_rsa = 2;
	//                 bytes signed_header_data = 10000; }
	header := append(protoBytesField(2, proof), protoBytesField(10000, signedData)...)

	var out bytes.Buffer
	out.WriteString("Cr24")
	_ = binary.Write(&out, binary.LittleEndian, uint32(3))
	_ = binary.Write(&out, binary.LittleEndian, uint32(len(header)))
	out.Write(header)
	out.Write(zipBytes)
	return out.Bytes(), nil
}

// CRXBytes builds and caches the signed CRX for the configured public URL.
func (s *Server) CRXBytes() ([]byte, string, error) {
	cacheKey := s.publicURL + "|" + s.extVer
	s.crxMu.Lock()
	defer s.crxMu.Unlock()
	if s.crxBytes != nil && s.crxKey == cacheKey {
		return s.crxBytes, s.extID, nil
	}
	zipBytes, err := s.buildExtensionZip(true)
	if err != nil {
		return nil, "", err
	}
	crx, err := s.buildCRXFromZip(zipBytes)
	if err != nil {
		return nil, "", err
	}
	s.crxBytes = crx
	s.crxKey = cacheKey
	return crx, s.extID, nil
}

func (s *Server) handleUpdateXML(w http.ResponseWriter, r *http.Request) {
	codebase := html.EscapeString(s.publicURL + "/ext/helium-syncer.crx")
	xml := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="%s">
    <updatecheck status="ok" codebase="%s" version="%s"/>
  </app>
</gupdate>
`, html.EscapeString(s.extID), codebase, html.EscapeString(s.extVer))
	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	_, _ = w.Write([]byte(xml))
}

func (s *Server) handleCRX(w http.ResponseWriter, r *http.Request) {
	crx, extID, err := s.CRXBytes()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "crx_error", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/x-chrome-extension")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="helium-syncer-%s.crx"`, extID))
	w.Header().Set("Content-Length", fmt.Sprintf("%d", len(crx)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(crx)
}

func (s *Server) handleExtensionZip(w http.ResponseWriter, r *http.Request) {
	zipBytes, err := s.buildExtensionZip(false)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "zip_error", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="helium-syncer-extension-%s.zip"`, s.extVer))
	w.Header().Set("Content-Length", fmt.Sprintf("%d", len(zipBytes)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(zipBytes)
}

func (s *Server) handleTweakPS1(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `inline; filename="tweak.ps1"`)
	_, _ = w.Write(assets.TweakPS1)
}

func (s *Server) handleTweakSH(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `inline; filename="tweak.sh"`)
	_, _ = w.Write(assets.TweakSH)
}

func (s *Server) handleInstallPage(w http.ResponseWriter, r *http.Request) {
	page := installPageHTML
	repl := strings.NewReplacer(
		"{{PUBLIC_URL}}", html.EscapeString(s.publicURL),
		"{{EXT_ID}}", html.EscapeString(s.extID),
		"{{EXT_VERSION}}", html.EscapeString(s.extVer),
		"{{CRX_URL}}", html.EscapeString(s.publicURL+"/ext/helium-syncer.crx"),
		"{{ZIP_URL}}", html.EscapeString(s.publicURL+"/ext/helium-syncer.zip"),
		"{{SERVER_VERSION}}", html.EscapeString(Version),
		"{{TWEAK_PS1_URL}}", html.EscapeString(s.publicURL+"/scripts/tweak.ps1"),
		"{{TWEAK_SH_URL}}", html.EscapeString(s.publicURL+"/scripts/tweak.sh"),
		"{{UPDATE_URL}}", html.EscapeString(s.publicURL+"/ext/update.xml"),
	)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(repl.Replace(page)))
}

func (s *Server) handleRoot(w http.ResponseWriter, r *http.Request) {
	http.Redirect(w, r, "/install", http.StatusFound)
}

// ExtensionID returns the server-hosted extension ID (useful in tests/CLI).
func (s *Server) ExtensionID() string { return s.extID }

// PublicURL returns the configured public base URL.
func (s *Server) PublicURL() string { return s.publicURL }

// DecodeBase64 is a small helper used by tests/CLI.
func DecodeBase64(s string) ([]byte, error) { return base64.StdEncoding.DecodeString(s) }

// Hex is a small helper for device fingerprints in tests.
func Hex(b []byte) string { return hex.EncodeToString(b) }
