package server

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

const (
	usernamePattern = `^[a-z0-9][a-z0-9_.-]{2,31}$`
	inviteAlphabet  = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	pqAlg           = "hybrid-x25519-mlkem768-aes256gcm"
)

var (
	usernameRe = regexp.MustCompile(usernamePattern)
	inviteRe   = regexp.MustCompile(`^[A-Z0-9]{12}$`)
)

// AuthInfo is the authenticated caller attached to a request.
type AuthInfo struct {
	User   User
	Device Device
	Token  Token
}

type deviceInput struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Platform  string `json:"platform"`
	X25519Pub string `json:"x25519Pub"`
	MLKEMPub  string `json:"mlkemPub"`
}

type validatedDevice struct {
	ID       string
	Name     string
	Platform string
	X25519   string
	MLKEM    string
	X25519B  []byte
	MLKEMB   []byte
}

func (s *Server) auth(next func(http.ResponseWriter, *http.Request, AuthInfo)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		h := r.Header.Get("Authorization")
		if !strings.HasPrefix(h, "Bearer ") {
			writeError(w, http.StatusUnauthorized, "unauthorized", "missing bearer token")
			return
		}
		raw := strings.TrimSpace(strings.TrimPrefix(h, "Bearer "))
		if raw == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "empty bearer token")
			return
		}
		th := hashHex([]byte(raw))
		var tok Token
		if err := s.db.Where("hash = ?", th).First(&tok).Error; err != nil {
			writeError(w, http.StatusUnauthorized, "unauthorized", "invalid token")
			return
		}
		var u User
		if err := s.db.First(&u, "id = ?", tok.UserID).Error; err != nil {
			writeError(w, http.StatusUnauthorized, "unauthorized", "account no longer exists")
			return
		}
		var d Device
		if err := s.db.Where("id = ? AND user_id = ?", tok.DeviceID, tok.UserID).First(&d).Error; err != nil {
			writeError(w, http.StatusUnauthorized, "device_revoked", "device was revoked")
			return
		}
		now := s.now()
		if now.Sub(tok.LastSeenAt) > 30*time.Second {
			_ = s.db.Model(&Token{}).Where("hash = ?", th).Update("last_seen_at", now).Error
			_ = s.db.Model(&Device{}).Where("id = ?", d.ID).Update("last_seen_at", now).Error
			tok.LastSeenAt = now
			d.LastSeenAt = now
		}
		next(w, r, AuthInfo{User: u, Device: d, Token: tok})
	}
}

// ---------- invites ----------

func normalizeUsername(u string) string { return strings.ToLower(strings.TrimSpace(u)) }

func normalizeInvite(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	var b strings.Builder
	for _, r := range code {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func generateInviteCode() (string, error) {
	raw, err := randomBytes(12)
	if err != nil {
		return "", err
	}
	var chars [12]byte
	for i := range chars {
		chars[i] = inviteAlphabet[int(raw[i])%len(inviteAlphabet)]
	}
	return string(chars[0:4]) + "-" + string(chars[4:8]) + "-" + string(chars[8:12]), nil
}

func (s *Server) createInvite(uses int, ttl time.Duration) (string, error) {
	var expires *time.Time
	if ttl > 0 {
		t := s.now().Add(ttl)
		expires = &t
	}
	return s.createInviteAt(uses, expires)
}

func (s *Server) createInviteAt(uses int, expires *time.Time) (string, error) {
	if uses < 1 {
		uses = 1
	}
	var code string
	for attempt := 0; attempt < 5; attempt++ {
		c, err := generateInviteCode()
		if err != nil {
			return "", err
		}
		norm := normalizeInvite(c)
		if !inviteRe.MatchString(norm) {
			continue
		}
		inv := Invite{CodeHash: hashHex([]byte(norm)), UsesLeft: uses, ExpiresAt: expires}
		if err := s.db.Create(&inv).Error; err == nil {
			code = c
			break
		}
	}
	if code == "" {
		return "", errors.New("could not generate a unique invite code")
	}
	return code, nil
}

// CreateInvite is the exported CLI wrapper for creating an invite.
func (s *Server) CreateInvite(uses int, expires *time.Time) (string, error) {
	return s.createInviteAt(uses, expires)
}

func consumeInviteTx(tx *gorm.DB, code string, now time.Time) error {
	norm := normalizeInvite(code)
	if !inviteRe.MatchString(norm) {
		return errors.New("invalid invite code")
	}
	h := hashHex([]byte(norm))
	var inv Invite
	if err := tx.Where("code_hash = ?", h).First(&inv).Error; err != nil {
		return errors.New("invalid invite code")
	}
	if inv.ExpiresAt != nil && now.After(*inv.ExpiresAt) {
		return errors.New("invite code expired")
	}
	if inv.UsesLeft <= 0 {
		return errors.New("invite code already used")
	}
	if inv.UsesLeft == 1 {
		return tx.Delete(&inv).Error
	}
	return tx.Model(&inv).Update("uses_left", gorm.Expr("uses_left - 1")).Error
}

// ---------- input validation ----------

func validateDevice(in deviceInput) (*validatedDevice, error) {
	id := strings.TrimSpace(in.ID)
	if _, err := uuid.Parse(id); err != nil {
		return nil, errors.New("device.id must be a UUID")
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = "Device"
	}
	if len([]rune(name)) > 80 {
		name = string([]rune(name)[:80])
	}
	platform := strings.TrimSpace(in.Platform)
	if len(platform) > 48 {
		platform = platform[:48]
	}
	xb, err := base64.StdEncoding.DecodeString(in.X25519Pub)
	if err != nil || len(xb) != 32 {
		return nil, errors.New("device.x25519Pub must be base64 of 32 bytes")
	}
	mb, err := base64.StdEncoding.DecodeString(in.MLKEMPub)
	if err != nil || len(mb) != 1184 {
		return nil, errors.New("device.mlkemPub must be base64 of 1184 bytes (ML-KEM-768 encapsulation key)")
	}
	return &validatedDevice{ID: id, Name: name, Platform: platform, X25519: in.X25519Pub, MLKEM: in.MLKEMPub, X25519B: xb, MLKEMB: mb}, nil
}

func validateAuthKey(s string) ([]byte, error) {
	b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(s))
	if err != nil || len(b) != 32 {
		return nil, errors.New("authKey must be base64 of 32 bytes")
	}
	return b, nil
}

func validatePWWrap(raw json.RawMessage) (string, error) {
	if len(raw) == 0 || len(raw) > 8192 {
		return "", errors.New("pwWrap is required and must be small")
	}
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
		return "", errors.New("pwWrap must be a JSON object")
	}
	compact, err := json.Marshal(obj)
	if err != nil {
		return "", err
	}
	return string(compact), nil
}

func newToken() (plain string, hash string, err error) {
	raw, err := randomBytes(32)
	if err != nil {
		return "", "", err
	}
	plain = base64.RawURLEncoding.EncodeToString(raw)
	return plain, hashHex([]byte(plain)), nil
}

// ---------- handlers ----------

func (s *Server) handleSalt(w http.ResponseWriter, r *http.Request) {
	username := normalizeUsername(r.URL.Query().Get("username"))
	if !usernameRe.MatchString(username) {
		writeError(w, http.StatusBadRequest, "invalid_username", "username must be 3-32 chars [a-z0-9_.-]")
		return
	}
	var u User
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		writeError(w, http.StatusNotFound, "user_not_found", "no such user")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"username": u.Username, "salt": u.Salt})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string          `json:"username"`
		Invite   string          `json:"invite"`
		Salt     string          `json:"salt"`
		AuthKey  string          `json:"authKey"`
		PWWrap   json.RawMessage `json:"pwWrap"`
		Device   deviceInput     `json:"device"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	username := normalizeUsername(req.Username)
	if !usernameRe.MatchString(username) {
		writeError(w, http.StatusBadRequest, "invalid_username", "username must be 3-32 chars [a-z0-9_.-]")
		return
	}
	saltB, err := base64.StdEncoding.DecodeString(strings.TrimSpace(req.Salt))
	if err != nil || len(saltB) != 16 {
		writeError(w, http.StatusBadRequest, "invalid_salt", "salt must be base64 of 16 bytes")
		return
	}
	authB, err := validateAuthKey(req.AuthKey)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_auth_key", err.Error())
		return
	}
	pwWrap, err := validatePWWrap(req.PWWrap)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_pw_wrap", err.Error())
		return
	}
	dev, err := validateDevice(req.Device)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_device", err.Error())
		return
	}

	now := s.now()
	plainToken, tokHash, err := newToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "token_error", "could not generate token")
		return
	}
	userID := uuid.NewString()
	var created User
	err = s.db.Transaction(func(tx *gorm.DB) error {
		var count int64
		if err := tx.Model(&User{}).Where("username = ?", username).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return errConflict("username_taken", "username is already registered")
		}
		switch s.cfg.Registration {
		case "closed":
			return errForbidden("registration_closed", "registration is closed")
		case "invite":
			if strings.TrimSpace(req.Invite) == "" {
				return errForbidden("invite_required", "an invite code is required")
			}
			if err := consumeInviteTx(tx, req.Invite, now); err != nil {
				return errForbidden("invalid_invite", err.Error())
			}
		case "open":
			// no invite needed
		}
		var dcount int64
		if err := tx.Model(&Device{}).Where("id = ?", dev.ID).Count(&dcount).Error; err != nil {
			return err
		}
		if dcount > 0 {
			return errConflict("device_exists", "device id already registered")
		}
		u := User{
			ID:          userID,
			Username:    username,
			Salt:        b64(saltB),
			AuthHash:    hashHex(authB),
			PWWrap:      pwWrap,
			QuotaBytes:  s.cfg.QuotaMB * 1024 * 1024,
			HistoryDays: s.cfg.HistoryDays,
			CreatedAt:   now,
		}
		if err := tx.Create(&u).Error; err != nil {
			return err
		}
		d := Device{ID: dev.ID, UserID: userID, Name: dev.Name, Platform: dev.Platform, X25519Pub: dev.X25519, MLKEMPub: dev.MLKEM, CreatedAt: now, LastSeenAt: now}
		if err := tx.Create(&d).Error; err != nil {
			return err
		}
		t := Token{Hash: tokHash, UserID: userID, DeviceID: dev.ID, CreatedAt: now, LastSeenAt: now}
		if err := tx.Create(&t).Error; err != nil {
			return err
		}
		created = u
		return nil
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"token":       plainToken,
		"userId":      created.ID,
		"username":    created.Username,
		"deviceId":    dev.ID,
		"pwWrap":      json.RawMessage(created.PWWrap),
		"quotaBytes":  created.QuotaBytes,
		"historyDays": created.HistoryDays,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string      `json:"username"`
		AuthKey  string      `json:"authKey"`
		Device   deviceInput `json:"device"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	username := normalizeUsername(req.Username)
	if !usernameRe.MatchString(username) {
		writeError(w, http.StatusBadRequest, "invalid_username", "invalid username")
		return
	}
	authB, err := validateAuthKey(req.AuthKey)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_auth_key", err.Error())
		return
	}
	dev, err := validateDevice(req.Device)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_device", err.Error())
		return
	}
	rateKey := clientIP(r) + "|" + username
	if !s.allowLogin(rateKey) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "too many failed sign-in attempts; try again later")
		return
	}
	var u User
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		s.recordLoginFailure(rateKey)
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "invalid username or password")
		return
	}
	expected := hashHex(authB)
	if subtle.ConstantTimeCompare([]byte(u.AuthHash), []byte(expected)) != 1 {
		s.recordLoginFailure(rateKey)
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "invalid username or password")
		return
	}
	s.clearLoginFailures(rateKey)

	now := s.now()
	plainToken, tokHash, err := newToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "token_error", "could not generate token")
		return
	}
	err = s.db.Transaction(func(tx *gorm.DB) error {
		var existing Device
		err := tx.Where("id = ?", dev.ID).First(&existing).Error
		if err == nil {
			if existing.UserID != u.ID {
				return errConflict("device_exists", "device id belongs to another account")
			}
			if err := tx.Model(&existing).Updates(map[string]any{
				"name": dev.Name, "platform": dev.Platform,
				"x25519_pub": dev.X25519, "mlkem_pub": dev.MLKEM, "last_seen_at": now,
			}).Error; err != nil {
				return err
			}
		} else if errors.Is(err, gorm.ErrRecordNotFound) {
			d := Device{ID: dev.ID, UserID: u.ID, Name: dev.Name, Platform: dev.Platform, X25519Pub: dev.X25519, MLKEMPub: dev.MLKEM, CreatedAt: now, LastSeenAt: now}
			if err := tx.Create(&d).Error; err != nil {
				return err
			}
		} else {
			return err
		}
		t := Token{Hash: tokHash, UserID: u.ID, DeviceID: dev.ID, CreatedAt: now, LastSeenAt: now}
		return tx.Create(&t).Error
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":       plainToken,
		"userId":      u.ID,
		"username":    u.Username,
		"deviceId":    dev.ID,
		"pwWrap":      json.RawMessage(u.PWWrap),
		"quotaBytes":  u.QuotaBytes,
		"historyDays": u.HistoryDays,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	if err := s.db.Where("hash = ?", a.Token.Hash).Delete(&Token{}).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not sign out")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var req struct {
		AuthKey string          `json:"authKey"`
		PWWrap  json.RawMessage `json:"pwWrap"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	authB, err := validateAuthKey(req.AuthKey)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_auth_key", err.Error())
		return
	}
	pwWrap, err := validatePWWrap(req.PWWrap)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_pw_wrap", err.Error())
		return
	}
	err = s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", a.User.ID).Updates(map[string]any{
			"auth_hash": hashHex(authB), "pw_wrap": pwWrap,
		}).Error; err != nil {
			return err
		}
		// Keep the current device signed in; sign out everywhere else.
		return tx.Where("user_id = ? AND hash <> ?", a.User.ID, a.Token.Hash).Delete(&Token{}).Error
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not change password")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	head := s.headSeq(a.User.ID)
	var deviceCount, entryCount, snapshotCount, inboxCount int64
	s.db.Model(&Device{}).Where("user_id = ?", a.User.ID).Count(&deviceCount)
	s.db.Model(&Entry{}).Where("user_id = ?", a.User.ID).Count(&entryCount)
	s.db.Model(&Snapshot{}).Where("user_id = ?", a.User.ID).Count(&snapshotCount)
	s.db.Model(&InboxItem{}).Where("user_id = ? AND to_device = ?", a.User.ID, a.Device.ID).Count(&inboxCount)
	writeJSON(w, http.StatusOK, map[string]any{
		"userId":        a.User.ID,
		"username":      a.User.Username,
		"createdAt":     a.User.CreatedAt,
		"quotaBytes":    a.User.QuotaBytes,
		"usedBytes":     a.User.UsedBytes,
		"historyDays":   a.User.HistoryDays,
		"device":        makeDeviceView(a.Device, a.Device.ID),
		"devices":       deviceCount,
		"entries":       entryCount,
		"snapshots":     snapshotCount,
		"inbox":         inboxCount,
		"headSeq":       head,
		"publicUrl":     s.publicURL,
		"serverVersion": Version,
		"extensionId":   s.extID,
		"extensionVer":  s.extVer,
		"registration":  s.cfg.Registration,
	})
}

type deviceView struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Platform      string    `json:"platform"`
	CreatedAt     time.Time `json:"createdAt"`
	LastSeenAt    time.Time `json:"lastSeenAt"`
	Current       bool      `json:"current"`
	X25519Pub     string    `json:"x25519Pub"`
	MLKEMPub      string    `json:"mlkemPub"`
	PQAlg         string    `json:"pqAlg"`
	PQFingerprint string    `json:"pqFingerprint"`
}

func makeDeviceView(d Device, currentID string) deviceView {
	fp := hashHex(append([]byte(d.X25519Pub+"|"), []byte(d.MLKEMPub)...))
	if len(fp) > 16 {
		fp = fp[:16]
	}
	return deviceView{
		ID: d.ID, Name: d.Name, Platform: d.Platform, CreatedAt: d.CreatedAt, LastSeenAt: d.LastSeenAt,
		Current: d.ID == currentID, X25519Pub: d.X25519Pub, MLKEMPub: d.MLKEMPub, PQAlg: pqAlg, PQFingerprint: fp,
	}
}

func (s *Server) handleDevices(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var devs []Device
	if err := s.db.Where("user_id = ?", a.User.ID).Order("created_at asc").Find(&devs).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not list devices")
		return
	}
	out := make([]deviceView, 0, len(devs))
	for _, d := range devs {
		out = append(out, makeDeviceView(d, a.Device.ID))
	}
	writeJSON(w, http.StatusOK, map[string]any{"devices": out})
}

func (s *Server) handleDeleteDevice(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	id := r.PathValue("id")
	var d Device
	if err := s.db.Where("id = ? AND user_id = ?", id, a.User.ID).First(&d).Error; err != nil {
		writeError(w, http.StatusNotFound, "device_not_found", "device not found")
		return
	}
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ? AND device_id = ?", a.User.ID, id).Delete(&Token{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND to_device = ?", a.User.ID, id).Delete(&InboxItem{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND to_device = ?", a.User.ID, id).Delete(&Envelope{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ? AND user_id = ?", id, a.User.ID).Delete(&Device{}).Error
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not revoke device")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "current": id == a.Device.ID})
}

// ---------- PQ envelopes ----------

func (s *Server) handleCreateEnvelope(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var req struct {
		To              string `json:"to"`
		Alg             string `json:"alg"`
		EphPub          string `json:"ephPub"`
		MLKEMCiphertext string `json:"mlkemCiphertext"`
		Nonce           string `json:"nonce"`
		WrappedKey      string `json:"wrappedKey"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if strings.TrimSpace(req.To) == "" {
		writeError(w, http.StatusBadRequest, "missing_target", "to device id is required")
		return
	}
	var target Device
	if err := s.db.Where("id = ? AND user_id = ?", req.To, a.User.ID).First(&target).Error; err != nil {
		writeError(w, http.StatusNotFound, "device_not_found", "target device not found")
		return
	}
	if req.Alg != pqAlg {
		writeError(w, http.StatusBadRequest, "unsupported_alg", "alg must be "+pqAlg)
		return
	}
	ephB, err := base64.StdEncoding.DecodeString(req.EphPub)
	if err != nil || len(ephB) != 32 {
		writeError(w, http.StatusBadRequest, "invalid_envelope", "ephPub must be base64 of 32 bytes")
		return
	}
	ctB, err := base64.StdEncoding.DecodeString(req.MLKEMCiphertext)
	if err != nil || len(ctB) != 1088 {
		writeError(w, http.StatusBadRequest, "invalid_envelope", "mlkemCiphertext must be base64 of 1088 bytes")
		return
	}
	nonceB, err := base64.StdEncoding.DecodeString(req.Nonce)
	if err != nil || len(nonceB) != 12 {
		writeError(w, http.StatusBadRequest, "invalid_envelope", "nonce must be base64 of 12 bytes")
		return
	}
	wrapB, err := base64.StdEncoding.DecodeString(req.WrappedKey)
	if err != nil || len(wrapB) < 16 || len(wrapB) > 512 {
		writeError(w, http.StatusBadRequest, "invalid_envelope", "wrappedKey must be base64 of 16..512 bytes")
		return
	}
	env := Envelope{
		ID: uuid.NewString(), UserID: a.User.ID, ToDevice: req.To, FromDevice: a.Device.ID,
		Alg: req.Alg, EphPub: req.EphPub, MLKEMCiphertext: req.MLKEMCiphertext,
		Nonce: req.Nonce, WrappedKey: req.WrappedKey, CreatedAt: s.now(),
	}
	if err := s.db.Create(&env).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not store envelope")
		return
	}
	s.hub.Notify(a.User.ID)
	writeJSON(w, http.StatusCreated, map[string]any{"id": env.ID, "createdAt": env.CreatedAt})
}

func (s *Server) handleListEnvelopes(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var envs []Envelope
	if err := s.db.Where("user_id = ? AND to_device = ?", a.User.ID, a.Device.ID).Order("created_at asc").Find(&envs).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not list envelopes")
		return
	}
	names := map[string]string{}
	var devs []Device
	_ = s.db.Where("user_id = ?", a.User.ID).Find(&devs).Error
	for _, d := range devs {
		names[d.ID] = d.Name
	}
	out := make([]map[string]any, 0, len(envs))
	for _, e := range envs {
		out = append(out, map[string]any{
			"id": e.ID, "fromDevice": e.FromDevice, "fromDeviceName": names[e.FromDevice],
			"alg": e.Alg, "ephPub": e.EphPub, "mlkemCiphertext": e.MLKEMCiphertext,
			"nonce": e.Nonce, "wrappedKey": e.WrappedKey, "createdAt": e.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"envelopes": out})
}

func (s *Server) handleDeleteEnvelope(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	id := r.PathValue("id")
	res := s.db.Where("id = ? AND user_id = ? AND to_device = ?", id, a.User.ID, a.Device.ID).Delete(&Envelope{})
	if res.Error != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not delete envelope")
		return
	}
	if res.RowsAffected == 0 {
		writeError(w, http.StatusNotFound, "not_found", "envelope not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---------- login rate limit ----------

func (s *Server) allowLogin(key string) bool {
	s.loginMu.Lock()
	defer s.loginMu.Unlock()
	cutoff := s.now().Add(-5 * time.Minute)
	attempts := s.attempts[key]
	kept := attempts[:0]
	for _, t := range attempts {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(s.attempts, key)
	} else {
		s.attempts[key] = kept
	}
	return len(kept) < 20
}

func (s *Server) recordLoginFailure(key string) {
	s.loginMu.Lock()
	defer s.loginMu.Unlock()
	s.attempts[key] = append(s.attempts[key], s.now())
}

func (s *Server) clearLoginFailures(key string) {
	s.loginMu.Lock()
	defer s.loginMu.Unlock()
	delete(s.attempts, key)
}

func clientIP(r *http.Request) string {
	if forwarded := r.Header.Get("X-Forwarded-For"); forwarded != "" {
		parts := strings.Split(forwarded, ",")
		if len(parts) > 0 && strings.TrimSpace(parts[0]) != "" {
			return strings.TrimSpace(parts[0])
		}
	}
	host := r.RemoteAddr
	if i := strings.LastIndex(host, ":"); i > 0 {
		host = host[:i]
	}
	return host
}

// ---------- typed domain errors ----------

type domainError struct {
	status  int
	code    string
	message string
}

func (e *domainError) Error() string { return e.code + ": " + e.message }

func errConflict(code, msg string) error {
	return &domainError{status: http.StatusConflict, code: code, message: msg}
}
func errForbidden(code, msg string) error {
	return &domainError{status: http.StatusForbidden, code: code, message: msg}
}

func writeDomainError(w http.ResponseWriter, err error) {
	var de *domainError
	if errors.As(err, &de) {
		writeError(w, de.status, de.code, de.message)
		return
	}
	writeError(w, http.StatusInternalServerError, "internal_error", fmt.Sprintf("internal error: %v", err))
}

// keep context imported for future use in this file
var _ = context.Background
